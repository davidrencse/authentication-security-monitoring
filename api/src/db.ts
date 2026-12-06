import oracledb from "oracledb";
import { config } from "./config.js";

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
oracledb.fetchAsString = [oracledb.CLOB];

let pool: oracledb.Pool | undefined;

export async function initDb(): Promise<void> {
  pool = await oracledb.createPool({ ...config.oracle, poolMin: 2, poolMax: 4, queueTimeout: 15000, queueMax: 32 });
}

export async function query<T = Record<string, unknown>>(
  sql: string,
  binds: oracledb.BindParameters = {},
): Promise<T[]> {
  if (!pool) throw new Error("DB pool not initialized");
  const conn = await pool.getConnection();
  conn.callTimeout = 5000;
  try {
    const result = await conn.execute<T>(sql, binds, { autoCommit: true });
    return result.rows ?? [];
  } finally {
    await conn.close();
  }
}

export async function closeDb(): Promise<void> {
  await pool?.close(5);
}

export async function transaction<T>(work: (connection: oracledb.Connection) => Promise<T>): Promise<T> {
  if (!pool) throw new Error("DB pool not initialized");
  const connection = await pool.getConnection();
  connection.callTimeout = 5000;
  try {
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    await connection.close();
  }
}
