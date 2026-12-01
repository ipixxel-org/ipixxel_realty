"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Toaster } from "sonner";
import { FormDesigner } from "@/components/superadmin/forms/FormDesigner";
import { useSaveForm } from "@/components/forms/FormNotice";
import { getFormDef } from "@/lib/openpage/forms-backend";

export default function SuperAdminFormEditorPage() {
  const params = useParams<{ id: string }>();
  const [form, setForm] = useState<Awaited<ReturnType<typeof getFormDef>> | null>(null);
  const [missing, setMissing] = useState(false);
  const { save, saving, notice } = useSaveForm("admin", "/admin-console/forms");

  useEffect(() => {
    const id = params.id;
    if (!id) return;
    getFormDef("admin", id)
      .then(setForm)
      .catch(() => setMissing(true));
  }, [params.id]);

  if (missing) {
    return (
      <div className="card" style={{ padding: 24 }}>
        <h2 style={{ marginTop: 0 }}>Form not found</h2>
        <p className="muted">This form no longer exists in the platform library.</p>
        <Link href="/admin-console/forms" className="btn btn-primary" style={{ marginTop: 12, display: "inline-flex" }}>
          Back to Form Builder
        </Link>
      </div>
    );
  }

  if (!form) return <p className="muted">Loading form…</p>;

  return (
    <div>
      <Toaster theme="light" position="bottom-right" />
      <FormDesigner
        form={form}
        onChange={(next) => setForm((prev) => ({ ...next, backendId: prev?.backendId ?? "" }))}
        onSave={() => void save(params.id, form)}
        backHref="/admin-console/forms"
        backLabel="Back to Forms"
        isSaving={saving}
      />
      {notice}
    </div>
  );
}