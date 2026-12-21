import careConfig from '../frontend/vite.config.js';
import runContext from './run-context.cjs';
import path from 'node:path';

export default {
    ...careConfig,
    envDir: false,
    // Keep the optimizer cache and process lock separate from the developer's Vite server.
    cacheDir: path.join(runContext.runtime, 'vite'),
};
