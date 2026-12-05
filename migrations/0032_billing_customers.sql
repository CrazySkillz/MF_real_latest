CREATE TABLE IF NOT EXISTS billing_customers (
  user_id text PRIMARY KEY,
  customer_id text NOT NULL UNIQUE
);
