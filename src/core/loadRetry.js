/** Run an async loader with a timeout, retrying a few times with back-off. */
export async function loadRetry(load, { attempts = 3, timeoutMs = 20000 } = {}) {
  for (let n = 1; ; n++) {
    let timer;
    try {
      return await Promise.race([load(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), timeoutMs);
      })]);
    } catch (err) {
      if (n >= attempts) throw err;
      await new Promise((r) => setTimeout(r, 400 * 2 ** n));
    } finally {
      clearTimeout(timer);
    }
  }
}
