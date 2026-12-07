/* 桌纸 · 界面交互、动画反馈、操作音效与人机对手 */
(function () {
  'use strict';
  const E = window.ZZEngine;
  const SFX = window.ZZSfx;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const DIR_ORDER = ['up', 'left', 'down', 'right'];
  const HINTS = {
    move: '消耗 1 行动点 / 格 · 点绿色格或方向键移动',
    normal: '消耗 1 行动点 + 1 进攻点 · 四向 1×4 弓箭 · 2 伤害并触发追猎',
    skill: '消耗 1 行动点 · 位移 1 格 + 5×5 锁定微箭 · 冷却 3 回合',
    ult: '绝技点满 4 可用 · 消耗全部绝技点与行动点 · 三连箭 3 / 3 / 1'
  };
  const TAB_CN = { move: '移动', normal: '普攻', skill: '随手技', ult: '绝技' };

  let game = null, mode = 'ai', sel = 'move';
  let timer = null, deadline = 0, aiBusy = false, busy = false, toastTimer = null;

  function S() { return game.getState(); }
  function esc(t) {
    return String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  }
  function delay(ms) { return new Promise(r => setTimeout(r, ms)); }
  function nextFrame() { return new Promise(r => requestAnimationFrame(r)); }
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
  }
  function lockUI(on) {
    $$('#tabs button, #pad button, #endBtn, #modeBtn, #restartBtn, #muteBtn')
      .forEach(b => { b.disabled = on; });
  }
  function syncMute() {
    const b = $('#muteBtn');
    b.textContent = SFX.isMuted() ? '🔇' : '🔊';
    b.classList.toggle('off', SFX.isMuted());
  }

  // ---------- 渲染 ----------
  function render() {
    const s = S(), c = s.char;
    const p = s.players[s.turn];

    $('#score').innerHTML = s.players.map((q, i) => `
      <div class="pc ${i === 1 ? 'p1' : ''} ${i === s.turn && !s.over ? 'active' : ''}">
        <div class="nm">${q.name}<em>${i === s.turn && !s.over ? '● 行动中' : ''}</em></div>
        <div class="role">${c.name}｜${c.ap} 行动 / ${c.atk} 进攻 / 充能 ${c.ultMax}</div>
        <div class="hpbar"><i style="width:${q.hp / c.hp * 100}%"></i></div>
        <div class="stats">
          <span>生命 <b>${q.hp}/${c.hp}</b></span>
          <span>行动 <b>${q.ap}</b></span>
          <span>进攻 <b>${q.atk}</b></span>
          <span class="${q.ult >= c.ultMax ? 'full' : ''}">绝技 <b>${q.ult}/${c.ultMax}</b></span>
          <span>随手技 <b>${q.cd > 0 ? '冷却' + q.cd : '就绪'}</b></span>
        </div>
      </div>`).join('<div class="vs">VS</div>');

    const wallSet = new Set(s.walls.map(([x, y]) => x + ',' + y));
    const myTurn = !(mode === 'ai' && s.turn === 1) && !s.over && !busy;
    const reach = new Set(), aim = new Set();
    if (myTurn && sel === 'move' && p.ap >= 1) {
      for (const d of DIR_ORDER) {
        if (!game.canMove(p, d)) continue;
        const [dx, dy] = E.DIRS[d];
        reach.add((p.x + dx) + ',' + (p.y + dy));
      }
    }
    if (myTurn && (sel === 'normal' || sel === 'ult')) {
      for (const d of DIR_ORDER) {
        for (const [x, y] of game.ray(p.x, p.y, d, 4)) aim.add(x + ',' + y);
      }
    }
    let html = '';
    for (let y = 0; y < s.H; y++) {
      for (let x = 0; x < s.W; x++) {
        const k = x + ',' + y;
        let cls = 'cell' + ((x + y) % 2 ? ' dark' : '');
        if (wallSet.has(k)) cls += ' wall';
        if (aim.has(k)) cls += ' aim';
        if (reach.has(k)) cls += ' reach';
        let inner = '';
        if (s.players[0].x === x && s.players[0].y === y) inner = '<div class="unit p0">弓</div>';
        else if (s.players[1].x === x && s.players[1].y === y) inner = '<div class="unit p1">弓</div>';
        html += `<div class="${cls}" data-x="${x}" data-y="${y}">${inner}</div>`;
      }
    }
    $('#board').innerHTML = html + '<div class="fx" id="fx"></div>';

    $('#log').innerHTML = s.log.slice(-9).reverse().map(t => {
      const c2 = (t.indexOf('——') === 0 || t.indexOf('🎲') === 0) ? 'hl'
        : (t.indexOf('受到') >= 0 || t.indexOf('获胜') >= 0) ? 'hit' : '';
      return `<p class="${c2}">${esc(t)}</p>`;
    }).join('');

    const avail = {
      move: p.ap >= 1,
      normal: p.ap >= 1 && p.atk >= 1,
      skill: p.ap >= 1 && p.cd === 0,
      ult: p.ap >= 1 && p.ult >= c.ultMax
    };
    if (myTurn && !avail[sel]) sel = 'move';
    $$('#tabs button').forEach(b => {
      b.classList.toggle('on', b.dataset.m === sel);
      b.disabled = !myTurn || !avail[b.dataset.m];
    });
    $$('#pad button[data-d]').forEach(b => { b.disabled = !myTurn || !avail[sel]; });
    $('#padMid').textContent = TAB_CN[sel];
    $('#endBtn').disabled = !myTurn;
    $('#hint').textContent = s.over ? '对局结束，点击「重开」再来一局'
      : myTurn ? HINTS[sel] : (busy ? '结算中…' : '电脑正在思考…');

    if (s.over) showOver();
  }

  function showOver() {
    const s = S();
    $('#ovTitle').textContent = s.winner === 0 ? '🏆 玩家 1 获胜'
      : (mode === 'ai' ? '电脑获胜' : '🏆 玩家 2 获胜');
    $('#ovSub').textContent = `第 ${s.round} 回合分出胜负 · ${s.players[s.winner].name} 将对手生命打至 0`;
    $('#overlay').classList.remove('hidden');
  }

  // ---------- 坐标换算 ----------
  function center(x, y) {
    const b = $('#board'), cell = b.children[y * 25 + x];
    const br = b.getBoundingClientRect(), cr = cell.getBoundingClientRect();
    return {
      x: cr.left - br.left + cr.width / 2,
      y: cr.top - br.top + cr.height / 2,
      size: cr.width
    };
  }
  function fxLayer() { return $('#fx'); }

  // ---------- 动画 ----------
  async function animateMove(ef) {
    const unit = $('#board .unit.p' + ef.player);
    const size = center(ef.from[0], ef.from[1]).size;
    const step = size + 1;
    const dx = (ef.to[0] - ef.from[0]) * step;
    const dy = (ef.to[1] - ef.from[1]) * step;
    SFX.play('move');
    if (!unit) { await delay(180); return; }
    unit.classList.add('moving');
    unit.style.transform = `translate(${dx}px,${dy}px) scale(1.30)`;
    await delay(160);
    unit.style.transform = `translate(${dx}px,${dy}px) scale(.82)`;
    await delay(105);
    // 保留位移 transform，等 render 重建单位后自然归位，避免回跳
    unit.style.transform = `translate(${dx}px,${dy}px) scale(1)`;
    unit.classList.remove('moving');
  }

  async function animateArrow(ef) {
    const fx = fxLayer(); if (!fx) return;
    const a = center(ef.from[0], ef.from[1]);
    const b = center(ef.to[0], ef.to[1]);
    const el = document.createElement('div');
    el.className = 'arrow ' + ef.kind;
    const ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
    el.style.left = a.x + 'px';
    el.style.top = a.y + 'px';
    el.style.transform = `rotate(${ang}deg)`;
    fx.appendChild(el);
    if (ef.kind === 'normal') SFX.play('normal');
    else if (ef.kind === 'micro') SFX.play('micro');
    else SFX.play('ultshot', ef.index);
    await nextFrame(); await nextFrame();
    el.style.left = b.x + 'px';
    el.style.top = b.y + 'px';
    await delay(215);
    el.classList.add('fade');
    setTimeout(() => el.remove(), 150);
  }

  async function animateHit(ef) {
    const fx = fxLayer(); if (!fx) return;
    const p = center(ef.at[0], ef.at[1]);
    const ring = document.createElement('div');
    ring.className = 'impact' + (ef.hunt ? ' hunt' : '');
    ring.style.left = p.x + 'px'; ring.style.top = p.y + 'px';
    fx.appendChild(ring);
    const dmg = document.createElement('div');
    dmg.className = 'dmg';
    dmg.style.left = p.x + 'px'; dmg.style.top = (p.y - 6) + 'px';
    dmg.innerHTML = '-' + ef.dmg + (ef.hunt ? '<small>追猎</small>' : '');
    fx.appendChild(dmg);
    const cell = $('#board').children[ef.at[1] * 25 + ef.at[0]];
    if (cell) cell.classList.add('shake');
    SFX.play('hit', ef.hunt);
    await delay(240);
    if (cell) cell.classList.remove('shake');
    setTimeout(() => { ring.remove(); dmg.remove(); }, 540);
  }

  async function animateCharge(ef) {
    const fx = fxLayer(); if (!fx) return;
    const p = center(ef.at[0], ef.at[1]);
    const el = document.createElement('div');
    el.className = 'charge';
    el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
    fx.appendChild(el);
    SFX.play('charge');
    await delay(400);
    el.remove();
  }

  async function playEffects(list) {
    for (const ef of (list || [])) {
      switch (ef.type) {
        case 'move': await animateMove(ef); break;
        case 'arrow': await animateArrow(ef); break;
        case 'hit': await animateHit(ef); break;
        case 'charge': await animateCharge(ef); break;
        case 'timeout':
          SFX.play('timeout'); toast('⏱ 超时，自动跳过回合'); await delay(200); break;
        case 'switch': SFX.play('switch'); break;
      }
    }
  }

  // ---------- 倒计时 ----------
  function stopTimer() { clearInterval(timer); timer = null; }
  function resetTimer() {
    stopTimer();
    const s = S();
    if (s.over) { $('#timerText').textContent = '—'; $('#timerFill').style.width = '0%'; return; }
    if (mode === 'ai' && s.turn === 1) {
      $('#timerText').textContent = 'AI'; $('#timerFill').style.width = '100%'; return;
    }
    deadline = Date.now() + 10000;
    updateTimer();
    timer = setInterval(updateTimer, 100);
  }
  function updateTimer() {
    const left = Math.max(0, deadline - Date.now());
    $('#timerFill').style.width = (left / 100) + '%';
    $('#timerText').textContent = (left / 1000).toFixed(1) + 's';
    if (left > 0) return;
    stopTimer();
    commit(game.timeout(), true);
  }

  // ---------- 统一提交：播放动画 → 渲染 → 重计倒计时 ----------
  async function commit(r, afterAI) {
    busy = true; lockUI(true); stopTimer();
    await playEffects(r.effects);
    busy = false;
    render();
    const s = S();
    if (s.over) {
      SFX.play(s.winner === 0 || mode === 'pvp' ? 'win' : 'lose');
      showOver();
    } else {
      resetTimer();
    }
    if (!s.over && afterAI && mode === 'ai' && s.turn === 1) runAI();
  }

  async function perform(type, dir, isAI) {
    if (busy) return false;
    const s = S();
    if (s.over || (!isAI && mode === 'ai' && s.turn === 1)) return false;
    const r = game.act(type, dir);
    if (!r.ok) { SFX.play('deny'); toast(r.msg); return false; }
    await commit(r, false);
    return true;
  }

  async function endTurnClick() {
    if (busy) return;
    const s = S();
    if (s.over || (mode === 'ai' && s.turn === 1)) return;
    await commit(game.endTurn(), true);
  }

  // ---------- 人机对手 ----------
  function dirToEnemy(p, e) {
    for (const d of DIR_ORDER) {
      const cells = game.ray(p.x, p.y, d, 4);
      if (cells.some(([x, y]) => x === e.x && y === e.y)) return d;
    }
    return null;
  }

  async function runAI() {
    if (aiBusy || busy) return;
    aiBusy = true;
    let steps = 0, stagnant = 0;
    await delay(420);
    while (!S().over && S().turn === 1 && mode === 'ai' && steps < 8) {
      const s = S(), p = s.players[1], e = s.players[0], c = s.char;
      const aimDir = dirToEnemy(p, e);
      let action = null;
      if (p.ult >= c.ultMax && p.ap >= 1 && aimDir) action = { type: 'ult', dir: aimDir };
      else if (p.atk >= 1 && p.ap >= 1 && aimDir) action = { type: 'normal', dir: aimDir };
      else if (p.cd === 0 && p.ap >= 1) {
        for (const d of DIR_ORDER) {
          if (!game.canMove(p, d)) continue;
          const [dx, dy] = E.DIRS[d], nx = p.x + dx, ny = p.y + dy;
          if (Math.abs(e.x - nx) <= 2 && Math.abs(e.y - ny) <= 2) {
            action = { type: 'skill', dir: d }; break;
          }
        }
      }
      if (!action && p.ap >= 1) {
        const curD = Math.abs(e.x - p.x) + Math.abs(e.y - p.y);
        const cand = [];
        for (const d of DIR_ORDER) {
          if (!game.canMove(p, d)) continue;
          const [dx, dy] = E.DIRS[d], nx = p.x + dx, ny = p.y + dy;
          cand.push({ d, dist: Math.abs(e.x - nx) + Math.abs(e.y - ny) });
        }
        cand.sort((a, b) => a.dist - b.dist);
        const better = cand.filter(o => o.dist < curD);
        if (better.length) { action = { type: 'move', dir: better[0].d }; stagnant = 0; }
        else {
          stagnant++;
          if (stagnant >= 2 || !cand.length) break;
          action = { type: 'move', dir: cand[0].d };
        }
      }
      if (!action) { await commit(game.endTurn(), false); break; }
      const done = await perform(action.type, action.dir, true);
      if (!done) break;
      steps++;
      await delay(220);
    }
    if (!S().over && S().turn === 1 && mode === 'ai') await commit(game.endTurn(), false);
    aiBusy = false;
  }

  function newGame(m) {
    if (m) mode = m;
    game = E.createGame({ mode });
    sel = 'move'; busy = false; aiBusy = false;
    stopTimer();
    $('#modeBtn').textContent = mode === 'ai' ? '人机' : '双人';
    $('#overlay').classList.add('hidden');
    SFX.unlock(); SFX.play('dice');
    render(); resetTimer(); syncMute();
    if (mode === 'ai' && S().turn === 1) runAI();
  }

  // ---------- 事件 ----------
  document.addEventListener('pointerdown', () => SFX.unlock(), { once: true });
  $('#muteBtn').onclick = () => {
    SFX.unlock();
    SFX.setMuted(!SFX.isMuted());
    syncMute();
    if (!SFX.isMuted()) SFX.play('tap');
    render();
  };
  $('#modeBtn').onclick = () => { SFX.play('tap'); newGame(mode === 'ai' ? 'pvp' : 'ai'); };
  $('#restartBtn').onclick = () => { SFX.play('tap'); newGame(); };
  $('#againBtn').onclick = () => { SFX.play('tap'); newGame(); };
  $('#endBtn').onclick = endTurnClick;
  $('#tabs').addEventListener('click', ev => {
    const b = ev.target.closest('button');
    if (!b || b.disabled) return;
    SFX.play('tap');
    sel = b.dataset.m; render();
  });
  $('#pad').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-d]');
    if (!b || b.disabled) return;
    perform(sel, b.dataset.d, false);
  });
  $('#board').addEventListener('click', ev => {
    const cell = ev.target.closest('.cell.reach');
    if (!cell) return;
    const s = S();
    if (s.over || sel !== 'move' || (mode === 'ai' && s.turn === 1) || busy) return;
    const x = +cell.dataset.x, y = +cell.dataset.y, p = s.players[s.turn];
    const dx = x - p.x, dy = y - p.y;
    let dir = null;
    if (dx === 1) dir = 'right'; else if (dx === -1) dir = 'left';
    else if (dy === 1) dir = 'down'; else if (dy === -1) dir = 'up';
    if (dir) perform('move', dir, false);
  });

  syncMute();
  newGame('ai');
})();
