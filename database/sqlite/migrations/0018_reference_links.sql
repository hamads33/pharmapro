-- Built-in reference catalogue links (additive; existing products, stock and history untouched).
-- The reference catalogue itself is a separate read-only bundle; only the pharmacy's choice of
-- "this product is that exact reference pack" is stored here. One pack links to at most one
-- product and a product to at most one pack. Unlinking is not offered: links are audit history.
CREATE TABLE reference_links (
  product_id            TEXT PRIMARY KEY NOT NULL REFERENCES products (id),
  reference_medicine_id TEXT NOT NULL CHECK (length(reference_medicine_id) BETWEEN 1 AND 80),
  reference_pack_id     TEXT NOT NULL UNIQUE CHECK (length(reference_pack_id) BETWEEN 1 AND 80),
  dataset_version       TEXT NOT NULL,
  linked_at             TEXT NOT NULL,
  linked_by             TEXT NOT NULL REFERENCES users (id)
) STRICT;
CREATE INDEX reference_links_medicine ON reference_links (reference_medicine_id);
