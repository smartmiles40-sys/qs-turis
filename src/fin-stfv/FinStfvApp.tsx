// src/fin-stfv/FinStfvApp.tsx
// -----------------------------------------------------------------------------
// FINANCEIRO - STFV — casca da área (10/12/2026). Vazia por enquanto: as telas
// (lançamentos, contas a pagar/receber, DRE, fluxo de caixa) entram depois, com
// os dados num banco próprio, fora do banco do QS. Ver ./acesso.
// -----------------------------------------------------------------------------
import { useQsAuth } from "@/contexts/QsAuthContext";
import AppShell from "@/components/ui/AppShell";
import { EmptyState, Page, PageHeader } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import SinoDeAvisos from "@/avisos/SinoDeAvisos";
import { comercialDividido } from "@/area/CascaDeArea";
import { sairDoFinStfv } from "./acesso";

export default function FinStfvApp() {
  const { currentUser, area } = useQsAuth();
  return (
    <AppShell setor={area} naFinStfv groups={[{ items: [{ id: "inicio", label: "Visão geral", icon: Icon.dinheiro }] }]}
      active="inicio" onNavigate={() => window.scrollTo(0, 0)} notifications={<SinoDeAvisos />}
      comercial={comercialDividido(currentUser, "sdr")} onBeforeSwitch={sairDoFinStfv}>
      <Page>
        <PageHeader title="Financeiro - STFV" crumb="Área restrita" subtitle="Financeiro da empresa. Só você tem acesso." />
        <EmptyState icon={Icon.dinheiro} title="Em construção"
          description="Aqui vão entrar os lançamentos, contas a pagar e a receber, DRE e fluxo de caixa." />
      </Page>
    </AppShell>
  );
}
