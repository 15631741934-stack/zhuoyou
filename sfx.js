/* 桌纸 · 操作音效
 * 全部用 Web Audio 实时合成，不依赖任何音频文件，离线 / 桌面 PWA 下同样可用。
 * iOS 需在首次用户手势中 unlock()；系统静音键开启时浏览器会静音（系统行为）。 */
(function () {
  'use strict';
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx = null, noiseBuf = null, muted = false;

  try { muted = localStorage.getItem('zz_muted') === '1'; } catch (e) {}

  function ensure() {
    if (!AC) return null;
    if (!ctx) {
      ctx = new AC();
      const len = Math.floor(ctx.sampleRate * 0.5);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function env(g, t0, dur, vol) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + Math.min(0.012, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }

  function tone(freq, dur, type, vol, slideTo, delaySec) {
    const c = ensure(); if (!c) return;
    const t0 = c.currentTime + (delaySec || 0);
    const o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    env(g, t0, dur, vol);
    o.connect(g); g.connect(c.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  function noise(dur, vol, freq, slideTo, delaySec) {
    const c = ensure(); if (!c || !noiseBuf) return;
    const t0 = c.currentTime + (delaySec || 0);
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = noiseBuf;
    f.type = 'bandpass';
    f.Q.value = 0.8;
    f.frequency.setValueAtTime(freq, t0);
    if (slideTo) f.frequency.exponentialRampToValueAtTime(Math.max(60, slideTo), t0 + dur);
    env(g, t0, dur, vol);
    s.connect(f); f.connect(g); g.connect(c.destination);
    s.start(t0); s.stop(t0 + dur + 0.02);
  }

  const BANK = {
    // 界面轻触
    tap() { tone(520, 0.045, 'sine', 0.045); },
    deny() { tone(150, 0.13, 'sawtooth', 0.075, 82); noise(0.09, 0.035, 500); },
    // 掷骰（旧版短提示）
    dice() {
      for (let i = 0; i < 3; i++) noise(0.055, 0.055, 1500 + i * 260, 700, i * 0.075);
      tone(300, 0.16, 'triangle', 0.05, 460, 0.24);
    },
    // 开场：骰子连续翻滚
    diceRoll() {
      for (let i = 0; i < 13; i++) {
        noise(0.048, 0.048, 1100 + (i % 4) * 380, 520, i * 0.088);
        tone(190 + (i % 3) * 55, 0.05, 'triangle', 0.028, 120, i * 0.088);
      }
    },
    // 开场：骰子定格「咔」
    diceStop() {
      noise(0.09, 0.11, 2600, 500);
      tone(880, 0.09, 'square', 0.065, 420);
      tone(1320, 0.14, 'sine', 0.06, 660, 0.055);
    },
    // 开场：闪电雷鸣
    thunder() {
      noise(0.72, 0.15, 1100, 85);
      noise(0.13, 0.10, 4800, 1300);
      tone(92, 0.68, 'sawtooth', 0.085, 40);
      tone(56, 0.85, 'sine', 0.11, 32);
    },
    // 开场：开战号角
    battle() {
      [392, 523, 659, 784].forEach((f, i) =>
        tone(f, 0.5, 'sawtooth', 0.055, null, i * 0.055)
      );
      tone(110, 0.48, 'square', 0.06, 55, 0.02);
      noise(0.4, 0.05, 600, 2600, 0.04);
    },
    // 开场：骰子连续翻滚（木质咔哒）
    diceRoll() {
      for (let i = 0; i < 9; i++) {
        noise(0.035, 0.05, 1100 + (i % 3) * 420, 480, i * 0.115);
        tone(190 + (i % 3) * 35, 0.045, 'triangle', 0.045, null, i * 0.115);
      }
    },
    // 开场：骰子落定
    diceLand() {
      noise(0.10, 0.085, 900, 260);
      tone(140, 0.16, 'triangle', 0.11, 90);
      tone(660, 0.18, 'sine', 0.055, 990, 0.05);
    },
    // 开场：闪电雷鸣
    thunder() {
      noise(0.80, 0.17, 190, 55);
      tone(54, 0.72, 'sawtooth', 0.11, 30);
      noise(0.18, 0.11, 4800, 1100, 0.02);
    },
    // 开场：开战！重击 + 上行号角
    battle() {
      tone(88, 0.44, 'square', 0.14, 44);
      noise(0.30, 0.11, 800, 160);
      [392, 523, 659, 784, 1047].forEach((f, i) =>
        tone(f, 0.24, 'triangle', 0.07, null, 0.10 + i * 0.085));
    },
    // 移动：短促弹跳
    move() { tone(240, 0.09, 'triangle', 0.11, 145); noise(0.05, 0.025, 1100); },
    // 普通攻击：弓弦 + 破空
    normal() { noise(0.20, 0.095, 2400, 700); tone(700, 0.17, 'sine', 0.06, 1500); },
    // 随手技：位移 + 微箭叮
    skill() {
      tone(300, 0.10, 'triangle', 0.09, 180);
      noise(0.12, 0.055, 1900, 900, 0.10);
      tone(980, 0.13, 'sine', 0.075, 1560, 0.20);
    },
    // 绝技蓄力
    charge() { tone(170, 0.36, 'sine', 0.10, 540); noise(0.30, 0.04, 700, 2200); },
    // 绝技单发
    ultshot(i) {
      noise(0.15, 0.105, 1700 + i * 220, 420);
      tone(150, 0.19, 'sawtooth', 0.07, 85);
    },
    // 微箭
    micro() { tone(1050, 0.12, 'sine', 0.07, 1650); noise(0.08, 0.04, 3200); },
    // 命中闷响 + 追猎亮音
    hit(hunt) {
      tone(125, 0.15, 'square', 0.115, 68);
      noise(0.11, 0.075, 950, 350);
      if (hunt) tone(1240, 0.20, 'sine', 0.055, 1880, 0.04);
    },
    // 回合切换
    switch() { tone(340, 0.08, 'triangle', 0.075, 250); },
    // 10 秒超时
    timeout() {
      tone(680, 0.09, 'square', 0.075, null, 0);
      tone(680, 0.09, 'square', 0.075, null, 0.14);
    },
    win() {
      [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.20, 'triangle', 0.085, null, i * 0.115));
    },
    lose() { tone(392, 0.24, 'triangle', 0.085, null, 0); tone(294, 0.34, 'triangle', 0.085, null, 0.20); }
  };

  function play(name, arg) {
    if (muted || !BANK[name]) return;
    try { BANK[name](arg); } catch (e) { /* 音频不可用时静默降级 */ }
  }

  window.ZZSfx = {
    unlock: ensure,
    play,
    setMuted(v) {
      muted = !!v;
      try { localStorage.setItem('zz_muted', muted ? '1' : '0'); } catch (e) {}
    },
    isMuted() { return muted; }
  };
})();
