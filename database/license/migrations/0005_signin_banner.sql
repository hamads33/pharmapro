-- A single public promotion. Drafts and expired placements stay private.
CREATE TABLE vendor_signin_banner (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 headline text NOT NULL DEFAULT '',
 message text NOT NULL DEFAULT '',
 artwork text NOT NULL DEFAULT '',
 placement text NOT NULL DEFAULT 'off' CHECK (placement IN ('off','signin','signup','both')),
 through_date date,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO vendor_signin_banner DEFAULT VALUES;
