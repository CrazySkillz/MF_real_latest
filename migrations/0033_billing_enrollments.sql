CREATE TABLE IF NOT EXISTS billing_enrollments (
  email text PRIMARY KEY,
  customer_id text NOT NULL UNIQUE,
  paid_session_id text UNIQUE,
  invitation_id text
);
