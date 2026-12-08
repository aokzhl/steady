window.runSmoke = async () => {
  const { promise: observed, resolve } = Promise.withResolvers();
  const unsubscribe = window.steadySmoke.onChanged((rows) => {
    if (rows.length > 0) resolve(rows);
  });
  try {
    const rollback = await window.steadySmoke.record('rollback fixture', true);
    const committed = await window.steadySmoke.record('completed focus result', false);
    const pushed = await observed;
    const history = await window.steadySmoke.list();
    return {
      requireType: typeof window.require,
      processType: typeof window.process,
      rolledBack: rollback.rolledBack,
      committed,
      pushed,
      history,
    };
  } finally {
    unsubscribe();
  }
};
