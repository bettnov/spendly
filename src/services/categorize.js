import { RuleModel } from '../models/Rule.js';

// Category suggestion and learning (R1, R2). Used by the payments code in step 4.
export function suggest(db, merchant) {
  return new RuleModel(db).suggest(merchant);
}

// Never call this for an own transfer (R2).
export function learn(db, merchant, categoryId) {
  new RuleModel(db).learn(merchant, categoryId);
}

export function deriveFromHistory(db) {
  return new RuleModel(db).deriveFromHistory();
}
