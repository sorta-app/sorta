/* At most n tasks at a time; the rest wait in order. */
export function semaphore(n) {
  let active = 0;
  const q = [];
  const next = () => {
    if (active < n && q.length) {
      active++;
      const { fn, res, rej } = q.shift();
      fn()
        .then(res, rej)
        .finally(() => {
          active--;
          next();
        });
    }
  };
  return (fn) =>
    new Promise((res, rej) => {
      q.push({ fn, res, rej });
      next();
    });
}
