-- AI usage per company, per day, per capability, provider and model (assessment C-5, AI-4).
-- Rollback: DROP TABLE ai_calls;
CREATE TABLE ai_calls (
  sb TEXT NOT NULL, day TEXT NOT NULL, capability TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0,
  usd_micros INTEGER NOT NULL DEFAULT 0, ms_total INTEGER NOT NULL DEFAULT 0, estimated INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (sb, day, capability, provider, model)
);
