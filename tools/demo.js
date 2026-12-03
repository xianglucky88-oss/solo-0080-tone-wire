import { scenarios } from './scenarios.js';
const requested = process.argv[2];
if (requested && !Object.hasOwn(scenarios, requested)) throw Error('未知的场景');
const result = requested ? scenarios[requested]() : Object.fromEntries(Object.entries(scenarios).map(([name, run]) => [name, run()]));
console.log(JSON.stringify(result, null, 2));
