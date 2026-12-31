let tick = 0;

console.log('sample-worker started');

const timer = setInterval(() => {
  tick += 1;
  if (tick % 4 === 0) {
    console.error(`[worker] simulated warning on tick ${tick}`);
  } else {
    console.log(`[worker] processed batch #${tick}`);
  }
}, 2000);

process.on('SIGTERM', () => {
  clearInterval(timer);
  console.log('sample-worker stopped cleanly');
  process.exit(0);
});
