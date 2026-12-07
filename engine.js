/* 桌纸 · 回合制竞技手游 —— 核心规则引擎（浏览器 / Node 通用）
 * 每次行动除状态变更外，还会输出 effects 事件流，供界面播放动画与音效。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ZZEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const W = 25, H = 15;
  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  const DIR_CN = { up: '上', down: '下', left: '左', right: '右' };
  const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };

  // 纸障：阻挡移动与箭矢。中央 y=6/7/8 为开阔主通道，双方从 (2,7)/(22,7) 出发。
  // 左右镜像对称，纵向掩体形成侧翼迂回路线。
  const WALL_LIST = [
    // 中央纵向纸墙（上、下两段，主通道留空）
    [12, 0], [12, 1], [12, 2], [12, 3], [12, 4], [12, 5],
    [12, 9], [12, 10], [12, 11], [12, 12], [12, 13], [12, 14],
    // 内层掩体
    [7, 4], [7, 10], [17, 4], [17, 10],
    [9, 2], [9, 12], [15, 2], [15, 12],
    // 外层掩体
    [5, 5], [5, 9], [19, 5], [19, 9],
    [3, 2], [3, 12], [21, 2], [21, 12]
  ];
  const WALLS = new Set(WALL_LIST.map(([x, y]) => x + ',' + y));

  const CHARS = {
    ranger: {
      id: 'ranger', name: '西部弓手',
      hp: 36, ap: 3, atk: 1, ultMax: 4,
      passive: '追猎：由自身发动造成的伤害，额外附加 1×敌人间隔距离 的伤害，并积攒 1 点绝技点',
      normal: { ap: 1, atk: 1, dmg: 2, width: 1, len: 4 },
      skill: { ap: 1, cd: 3, dmg: 1, radius: 2 },
      ult: { ap: 1, shots: [3, 3, 1], len: 4 }
    }
  };

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function createGame(opts) {
    opts = opts || {};
    const rng = opts.seed != null ? mulberry32(opts.seed) : Math.random;
    const mode = opts.mode === 'pvp' ? 'pvp' : 'ai';
    const C = CHARS.ranger;

    const players = [0, 1].map(i => ({
      id: i,
      name: i === 0 ? '玩家 1' : (mode === 'ai' ? '电脑' : '玩家 2'),
      char: 'ranger',
      x: i === 0 ? 2 : 22, y: 7,
      hp: C.hp, ap: 0, atk: 0, ult: 0, cd: 0,
      bonusAP: 0, apPenalty: 0
    }));

    // 掷骰定先手：各掷 1 枚 d6，点数大者先动，平局重掷
    let d1 = 0, d2 = 0;
    do {
      d1 = 1 + Math.floor(rng() * 6);
      d2 = 1 + Math.floor(rng() * 6);
    } while (d1 === d2);
    let turn = d1 > d2 ? 0 : 1;

    let round = 1, over = false, winner = null;
    let log = [], effects = [];

    function push(msg) { log.push(msg); if (log.length > 160) log.shift(); }
    function cur() { return players[turn]; }
    function foe() { return players[1 - turn]; }
    function inB(x, y) { return x >= 0 && x < W && y >= 0 && y < H; }
    function isWall(x, y) { return WALLS.has(x + ',' + y); }
    function occupied(x, y, exceptId) {
      return players.some(p => p.id !== exceptId && p.hp > 0 && p.x === x && p.y === y);
    }
    function canMove(p, dir) {
      const d = DIRS[dir]; if (!d) return false;
      const nx = p.x + d[0], ny = p.y + d[1];
      return inB(nx, ny) && !isWall(nx, ny) && !occupied(nx, ny, p.id);
    }
    function manhattan(a, b) { return Math.abs(a.x - b.x) + Math.abs(a.y - b.y); }
    function ray(x, y, dir, len) {
      const d = DIRS[dir], out = [];
      for (let i = 1; i <= len; i++) {
        const nx = x + d[0] * i, ny = y + d[1] * i;
        if (!inB(nx, ny) || isWall(nx, ny)) break;
        out.push([nx, ny]);
      }
      return out;
    }
    function rayHit(cells) {
      const e = foe();
      for (const [x, y] of cells) {
        if (e.hp > 0 && e.x === x && e.y === y) return e;
      }
      return null;
    }
    function arrowTo(cells, hit, from) {
      if (hit) return [hit.x, hit.y];
      return cells.length ? cells[cells.length - 1] : [from[0], from[1]];
    }
    function damage(src, target, base, hunt, label) {
      const dist = manhattan(src, target);
      const extra = hunt ? dist : 0;
      const total = base + extra;
      target.hp = Math.max(0, target.hp - total);
      effects.push({ type: 'hit', player: target.id, at: [target.x, target.y], dmg: total, hunt: !!hunt });
      push(`${label}：${target.name} 受到 ${total} 点伤害（基础 ${base}${hunt ? ' + 追猎 ' + extra : ''}），剩余 ${target.hp} 生命`);
      if (hunt) {
        src.ult = Math.min(C.ultMax, src.ult + 1);
        push(`「追猎」触发：间隔距离 ${dist} 格 → 额外 ${dist} 点伤害；${src.name} 绝技点 ${src.ult}/${C.ultMax}`);
      }
      if (target.hp <= 0) {
        over = true; winner = src.id;
        push(`${target.name} 生命归零，${src.name} 获胜！`);
      }
      return total;
    }
    function moveEffect(p, ox, oy, dir) {
      effects.push({ type: 'move', player: p.id, from: [ox, oy], to: [p.x, p.y], dir });
    }
    function fail(msg) { return { ok: false, msg, effects: [] }; }
    function ok(msg) { return { ok: true, msg: msg || '', effects: effects.slice() }; }

    function startTurn() {
      const p = cur();
      p.ap = Math.max(0, C.ap + p.bonusAP - p.apPenalty);
      p.atk = C.atk;
      if (p.bonusAP) push(`${p.name} 兑现位移转化：行动点 +${p.bonusAP}`);
      if (p.apPenalty) push(`${p.name} 受微箭减速：行动点 -${p.apPenalty}`);
      p.bonusAP = 0; p.apPenalty = 0;
      if (p.cd > 0) p.cd--;
      push(`—— 第 ${round} 回合｜${p.name} 行动：行动点 ${p.ap}｜进攻点 ${p.atk}｜绝技 ${p.ult}/${C.ultMax}｜随手技 ${p.cd > 0 ? '冷却 ' + p.cd + ' 回合' : '可用'} ——`);
    }

    function act(type, dir) {
      if (over) return fail('对局已结束');
      effects = [];
      const p = cur();

      if (type === 'move') {
        if (p.ap < 1) return fail('行动点不足');
        if (!canMove(p, dir)) return fail('该方向不可移动（边界 / 纸障 / 对手）');
        p.ap--;
        const ox = p.x, oy = p.y, d = DIRS[dir];
        p.x += d[0]; p.y += d[1];
        moveEffect(p, ox, oy, dir);
        push(`${p.name} 向${DIR_CN[dir]}移动 1 格 → (${p.x},${p.y})`);
        return ok();
      }

      if (type === 'normal') {
        if (p.atk < C.normal.atk || p.ap < C.normal.ap) return fail('需要 1 进攻点 + 1 行动点');
        p.atk -= C.normal.atk; p.ap -= C.normal.ap;
        push(`${p.name} 向${DIR_CN[dir]}发射普通攻击「1×4 弓箭」`);
        const from = [p.x, p.y];
        const cells = ray(p.x, p.y, dir, C.normal.len);
        const hit = rayHit(cells);
        effects.push({
          type: 'arrow', kind: 'normal', player: p.id, from,
          to: arrowTo(cells, hit, from), dir, hit: !!hit, index: 0
        });
        if (hit) damage(p, hit, C.normal.dmg, true, '普通攻击命中');
        else push('弓箭未命中任何目标');
        return ok();
      }

      if (type === 'skill') {
        const S = C.skill;
        if (p.cd > 0) return fail(`随手技冷却中（剩余 ${p.cd} 回合）`);
        if (p.ap < S.ap) return fail('行动点不足');
        if (!canMove(p, dir)) return fail('该方向无法位移，随手技未释放');
        p.ap -= S.ap;
        const ox = p.x, oy = p.y, d = DIRS[dir];
        p.x += d[0]; p.y += d[1];
        moveEffect(p, ox, oy, dir);
        p.cd = S.cd;
        push(`${p.name} 使用「随手技·追身微箭」：向${DIR_CN[dir]}位移 1 格 → (${p.x},${p.y})，进入 ${S.cd} 回合冷却`);
        const e = foe();
        if (e.hp > 0 && Math.abs(e.x - p.x) <= S.radius && Math.abs(e.y - p.y) <= S.radius) {
          push(`锁定以自身为中心 5×5 范围内的 ${e.name}`);
          effects.push({
            type: 'arrow', kind: 'micro', player: p.id,
            from: [p.x, p.y], to: [e.x, e.y], dir, hit: true, index: 0
          });
          damage(p, e, S.dmg, true, '微箭命中');
          e.apPenalty += 1;
          push(`${e.name} 下回合行动点 -1`);
        } else {
          push('以自身为中心 5×5 范围内未发现敌方目标');
        }
        return ok();
      }

      if (type === 'ult') {
        const U = C.ult;
        if (p.ult < C.ultMax) return fail(`绝技点未满（${p.ult}/${C.ultMax}）`);
        if (p.ap < U.ap) return fail('释放绝技需要至少 1 点行动点');
        p.ult = 0; p.ap = 0;
        push(`${p.name} 释放绝技「三连追猎箭」！消耗全部绝技点与全部行动点，方向：${DIR_CN[dir]}`);
        effects.push({ type: 'charge', player: p.id, at: [p.x, p.y] });
        const origin = [p.x, p.y];
        for (let i = 0; i < U.shots.length; i++) {
          const cells = ray(p.x, p.y, dir, U.len);
          const hit = rayHit(cells);
          const last = i === U.shots.length - 1;
          effects.push({
            type: 'arrow', kind: last ? 'ult-last' : 'ult', player: p.id,
            from: origin, to: arrowTo(cells, hit, origin), dir, hit: !!hit, index: i
          });
          if (hit) damage(p, hit, U.shots[i], last, `绝技第 ${i + 1} 发${last ? '（追猎）' : ''}`);
          else push(`绝技第 ${i + 1} 发未命中`);
          if (over) break;
        }
        const back = OPPOSITE[dir];
        if (!over && canMove(p, back)) {
          const ox = p.x, oy = p.y, d = DIRS[back];
          p.x += d[0]; p.y += d[1];
          moveEffect(p, ox, oy, back);
          push(`后坐力：向${DIR_CN[back]}位移 1 格 → (${p.x},${p.y})`);
        } else if (!over) {
          p.bonusAP += 1;
          push('贴墙体 / 边界，后坐位移失败 → 转化为下回合 +1 行动点');
        }
        return ok();
      }

      return fail('未知行动');
    }

    function endTurn(reason) {
      if (over) return fail('对局已结束');
      effects = [];
      if (reason) push(reason); else push(`${cur().name} 主动结束回合`);
      effects.push({ type: reason && reason.indexOf('10 秒') >= 0 ? 'timeout' : 'switch' });
      turn = 1 - turn;
      round++;
      startTurn();
      return ok();
    }

    function timeout() {
      if (over) return fail('对局已结束');
      return endTurn('⏱ 10 秒内未进行操作，自动跳过该回合');
    }

    function getState() {
      return {
        W, H, walls: WALL_LIST.map(a => a.slice()), dirs: Object.keys(DIRS),
        mode, turn, round, over, winner, dice: [d1, d2],
        players: players.map(p => Object.assign({}, p)),
        char: JSON.parse(JSON.stringify(CHARS.ranger)),
        log: log.slice(), effects: effects.slice()
      };
    }

    push(`🎲 掷骰定先手：玩家 1 掷出 ${d1}，${players[1].name} 掷出 ${d2} → ${players[turn].name} 先手`);
    startTurn();

    // 测试用：覆盖初始状态
    if (opts.override) {
      const o = opts.override;
      if (o.turn != null) turn = o.turn;
      if (o.round != null) round = o.round;
      if (o.over != null) over = o.over;
      if (o.winner != null) winner = o.winner;
      (o.players || []).forEach((q, i) => { if (q && players[i]) Object.assign(players[i], q); });
    }

    return {
      act, endTurn, timeout, getState, canMove, ray, manhattan,
      constants: { W, H, DIRS, DIR_CN, OPPOSITE, WALL_LIST, CHARS }
    };
  }

  return { createGame, W, H, DIRS, DIR_CN, OPPOSITE, WALL_LIST, CHARS };
});
