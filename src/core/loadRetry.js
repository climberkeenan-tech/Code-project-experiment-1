/**
 * Run an async loader with a timeout, retrying a few times with back-off. Time
 * is counted in timer ticks: a computer too busy to tick is not a stalled load.
 */
export async function loadRetry(load, { attempts = 3, timeoutMs = 30000 } = {}) {
  for (let n = 1; ; n++) {
    let timer;
    try {
      return await Promise.race([load(), new Promise((_, reject) => {
        let ticks = 0;
        timer = setInterval(() => { if (++ticks * 1000 >= timeoutMs) reject(new Error('timed out')); }, 1000);
      })]);
    } catch (err) {
      if (n >= attempts) throw err;
      await new Promise((r) => setTimeout(r, 400 * 2 ** n));
    } finally {
      clearInterval(timer);
    }
  }
}
