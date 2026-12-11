import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Share one provisioned reference database across the test suite.
 *
 * The bundled USDA snapshot is real, thousands of rows long. Building it in
 * every test file would dominate the suite for no extra coverage: the
 * separation tests in `reference-db.test.ts` exercise provisioning directly
 * and point at their own directory. A stable path also lets concurrent
 * workers reuse the atomic rename in `provision()`.
 */
const project = createHash("sha256").update(process.cwd()).digest("hex").slice(0, 8);
process.env.NUTRIPLAN_REFERENCE_DB_PATH ??= path.join(
  tmpdir(),
  `nutriplan-test-reference-${project}.sqlite`,
);
