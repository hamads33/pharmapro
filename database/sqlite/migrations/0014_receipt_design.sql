-- 0014 receipt designer. ADDITIVE ONLY. JSON choices for the receipt look (logo, header note,
-- which lines show, QR code, policy note, compact spacing). NULL = the original layout.
ALTER TABLE printer_settings ADD COLUMN receipt_design TEXT;
