import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { StoredRace } from "@/lib/race-analysis";

const storeDirectory = path.join(process.cwd(), "data", "races");

function filePath(raceId: string) {
  if (!/^[a-z0-9-]+_\d{4}-\d{2}-\d{2}_\d{2}$/.test(raceId)) {
    throw new Error("Invalid race ID");
  }
  return path.join(storeDirectory, `${raceId}.json`);
}

export async function saveRace(race: StoredRace) {
  await mkdir(storeDirectory, { recursive: true });
  const target = filePath(race.data.raceId);
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(race, null, 2), "utf8");
  await rename(temporary, target);
}

export async function getRace(raceId: string): Promise<StoredRace | null> {
  try {
    return JSON.parse(await readFile(filePath(raceId), "utf8")) as StoredRace;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}
