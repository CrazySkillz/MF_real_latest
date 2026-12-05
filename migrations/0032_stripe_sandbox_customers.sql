CREATE TABLE IF NOT EXISTS stripe_sandbox_customers (
  user_id text PRIMARY KEY,
  customer_id text NOT NULL UNIQUE
);
