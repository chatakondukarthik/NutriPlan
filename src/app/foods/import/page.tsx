import { InndbImporter } from "@/components/inndb-importer";
import { PageShell } from "@/components/page-shell";

export default function ImportPage() {
  return (
    <PageShell>
      <h1 className="font-display mt-1.5 text-[26px] font-bold leading-none tracking-tight text-ink">Import foods from CSV</h1>
      <p className="mt-1 text-xs text-muted">
        Paste an INDB food-composition table (or a CSV with the same columns). Imported
        foods are tagged INDB · measured. The default column mapping matches a typical
        INDB export; edit the JSON mapping if your columns differ.
      </p>
      <InndbImporter />
    </PageShell>
  );
}
