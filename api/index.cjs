// CommonJS Vercel Serverless entrypoint loading the pre-bundled Express app from dist/server.cjs
const serverModule = require('../dist/server.cjs');

module.exports = serverModule.default || serverModule;
