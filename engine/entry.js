// dist/mioti-sdk-engine.iife.js: the SDK and rooms for engine wrappers, as one classic script that
// defines the global `Mioti`. `Mioti.callJson` and `Mioti.rooms` take and return strings only.
export * from '../src/index.ts';
export * as rooms from './rooms-glue.js';
