-- Property, by hand: its kind and note, and every value it has had. Finnamon's properties keeps only the latest value,
-- so the triggers record each one however it is set (014_budget_limit_history's pattern), and a property that predates
-- this table starts with its value as of its updated_at.
CREATE TABLE IF NOT EXISTS sq_property_meta (
  name TEXT PRIMARY KEY COLLATE NOCASE,        -- properties.name
  kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('home','car','other')),
  note TEXT
);
CREATE TABLE IF NOT EXISTS sq_property_values (
  name  TEXT NOT NULL COLLATE NOCASE,          -- properties.name
  value REAL NOT NULL,
  as_of TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  note  TEXT
);
CREATE INDEX IF NOT EXISTS sq_property_values_name ON sq_property_values (name, as_of);
INSERT INTO sq_property_values (name, value, as_of)
  SELECT name, value, updated_at FROM properties p
  WHERE NOT EXISTS (SELECT 1 FROM sq_property_values v WHERE v.name = p.name);
CREATE TRIGGER IF NOT EXISTS sq_property_value_insert AFTER INSERT ON properties BEGIN
  INSERT INTO sq_property_values (name, value, as_of) VALUES (NEW.name, NEW.value, NEW.updated_at);
END;
CREATE TRIGGER IF NOT EXISTS sq_property_value_update AFTER UPDATE OF value, updated_at ON properties
  WHEN NEW.value IS NOT OLD.value OR NEW.updated_at IS NOT OLD.updated_at BEGIN
  INSERT INTO sq_property_values (name, value, as_of) VALUES (NEW.name, NEW.value, NEW.updated_at);
END;
