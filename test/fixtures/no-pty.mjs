// `node --import <this>`: node-pty fails to load, as where it has no binary for the platform
import { register } from 'module';
register('data:text/javascript,export async function resolve(s, c, next) { if (s === "node-pty") throw new Error("Failed to load native module: pty.node"); return next(s, c); }');
