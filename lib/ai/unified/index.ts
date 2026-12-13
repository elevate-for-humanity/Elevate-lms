/**
 * Unified agent surface (Item 5) — public entry point.
 * One shared chat surface, one shared memory, role-enforced delegation,
 * one consolidated result per task. See ./roles.ts for the Items 1-4 seams.
 */
export * from './roles';
export * from './shared-memory';
export * from './delegation-router';
export * from './consolidated-result';
export * from './shared-chat';
export * from './executors';
