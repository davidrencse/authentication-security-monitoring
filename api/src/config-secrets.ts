import { readFileSync } from "node:fs";

export function readRequiredSecret(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  minimumLength = 1,
): string {
  const direct = env[name];
  const file = env[`${name}_FILE`];
  if (direct !== undefined && file !== undefined) {
    throw new Error(`Do not configure both ${name} and ${name}_FILE`);
  }
  if (direct === undefined && file === undefined) {
    throw new Error(`Missing required secret ${name}`);
  }
  let value: string;
  if (file !== undefined) {
    try {
      value = readFileSync(file, "utf8").replace(/[\r\n]+$/, "");
    } catch {
      throw new Error(`Cannot read ${name}_FILE`);
    }
  } else {
    value = direct!;
  }
  if (value.length < minimumLength) {
    throw new Error(`${name} must contain at least ${minimumLength} characters`);
  }
  return value;
}
