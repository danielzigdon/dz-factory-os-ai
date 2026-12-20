// Tests run against a dedicated local database (synthetic data only).
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://yc:yc@localhost:5433/yc_test";
process.env.BETTER_AUTH_SECRET = "test-secret-local-only-0123456789abcdef";
process.env.BETTER_AUTH_URL = "http://localhost:3200";
process.env.INTAKE_HMAC_SECRET = "test-intake-secret";
process.env.PRIORITY_MODE = "mock";
