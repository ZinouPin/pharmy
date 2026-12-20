import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Container } from "@/components/layout/container";
import { PageHeader } from "@/components/layout/page-header";
import { CreateRequestForm } from "@/features/patient/CreateRequestForm";
import { Card, CardContent } from "@/components/ui/card";
import { useI18n } from "@/i18n";

/**
 * Create-request screen (F3.2) — route /patient/request/new.
 *
 * Hosts the CreateRequestForm and navigates to the new request's detail page on
 * success. Replaces the F1 placeholder.
 */
export function PatientNewRequestPage() {
  const navigate = useNavigate();
  const { t } = useI18n();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("patient.newRequest.title")}
        description={t("patient.newRequest.subtitle")}
        back={
          <Button asChild variant="ghost" size="sm">
            <Link to="/patient/requests">
              <ArrowLeft className="h-4 w-4" /> {t("patient.detail.back")}
            </Link>
          </Button>
        }
      />
      <Container size="xl" className="px-0">
        <Card>
          <CardContent className="p-5 sm:p-6">
            <CreateRequestForm
              onCreated={(id) => {
                toast.success(t("patient.newRequest.success"));
                navigate(`/patient/request/${id}`, { replace: true });
              }}
            />
          </CardContent>
        </Card>
      </Container>
    </div>
  );
}
