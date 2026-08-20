import { startServer } from './server';

startServer()
  .then((port) => {
    console.log(`Press Ctrl+C to stop. (http://localhost:${port})`);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
