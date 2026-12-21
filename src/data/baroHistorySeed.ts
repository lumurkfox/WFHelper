import seedData from "./baroHistorySeed.json";
import { normalizeBaroHistory, type BaroHistory } from "../../config/shared/baroHistory.js";

/** Bundled regular Baro Ki'Teer visits before the Worker archive began (2026-10-02). */
export const BARO_HISTORY_SEED: BaroHistory | null = normalizeBaroHistory(seedData);
