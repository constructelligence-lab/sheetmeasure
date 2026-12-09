import { createRequire } from 'node:module';
const core = createRequire(import.meta.url)('./index.js');

export const { geometry, scale, quantities, project } = core;
export default core;
