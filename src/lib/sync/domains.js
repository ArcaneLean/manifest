// The apps that sync with the GitLab data project, each in its own folder —
// see ARCHITECTURE.md §6.2 ("GitLab sync"). A domain (built by defineDomain
// in files.js) has:
//   id, label, dir, stores, storeNames, storeForPath, pathFor, rank, recordsToFiles
//   validatorFor(store, merged) -> (record, key) => error | null
//   buildSummary?(mergedStores, todayISO) -> object   (<dir>/summary.json)
//   readme?: string                                    (<dir>/README.md)
//   recordLabel(store, key, record) -> string          (sync screen)
import { hoursDomain } from "./hours/index.js";
import { tasksDomain } from "./tasks/index.js";
import { ledgerDomain } from "./ledger/index.js";
import { plannerDomain } from "./planner/index.js";
import ROOT_README from "./README.md?raw";

export const DOMAINS = [hoursDomain, tasksDomain, ledgerDomain, plannerDomain];
export const DOMAIN_IDS = DOMAINS.map((d) => d.id);
export { ROOT_README };

export const domainById = (id) => DOMAINS.find((d) => d.id === id) || null;

// Which domain a store belongs to (null: not synced).
export function domainOfStore(store) {
  return DOMAINS.find((d) => d.storeNames.includes(store)) || null;
}
