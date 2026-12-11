self.onmessage = e => {
  const { id, type, a } = e.data;
  const ok = r => self.postMessage({ id, r });
  try {
    if (type === 'init') { GNUBG.loadWeights(a.w); GNUBG.loadBearoff(a.b); ok(true); }
    else if (type === 'analyzeGame') { GNUBG.clearCache(); let last = 0; ok(AN.analyzeGame(a.rec, a.plies, f => { if (f - last > 0.02 || f === 1) { last = f; self.postMessage({ id, progress: f }); } })); }
    else if (type === 'analyzeMove') ok(AN.analyzeMove(a.s, a.p, a.d1, a.d2, a.cube, a.played, a.plies));
    else if (type === 'cube') ok(AN.cubeAction(a.s, a.p, a.cube, a.plies));
    else if (type === 'aiMove') ok(AN.aiMove(a.s, a.p, a.d1, a.d2, a.cube, a.level));
    else if (type === 'aiDouble') ok(AN.aiDouble(a.s, a.p, a.cube, a.level));
    else if (type === 'aiTake') ok(AN.aiTake(a.s, a.doubler, a.cube, a.level));
    else throw new Error('unknown ' + type);
  } catch (err) { self.postMessage({ id, error: String(err && err.stack || err) }); }
};
