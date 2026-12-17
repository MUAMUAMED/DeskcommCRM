"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { copyToClipboard } from "@/lib/clipboard";
import { useT } from "@/hooks/i18n/useT";
import { ChannelAiAccess } from "./ChannelAiAccess";
import { RenomearConexao } from "./RenomearConexao";

/**
 * Chat de vendedor do marketplace — MULTICONTAS.
 *
 * A organização liga quantas contas de vendedor quiser: cada uma tem o seu
 * token, o seu webhook e a sua conexão. As conversas de todas caem no mesmo
 * Inbox, marcadas pela conexão que as recebeu, e a resposta sai pela conta
 * certa.
 *
 * A marca vem do servidor (`label`): a tela não pode nomear provider
 * (`lint:channels`).
 */

const ROTA = "/api/v1/channels/chat-de-vendedor";
const CHAVE = ["canal-chat-de-vendedor"];

interface Conta {
  channel_session_id: string;
  seller_id: string | null;
  display_name: string | null;
  status: string | null;
  has_token: boolean;
  webhook_url: string | null;
}

interface Estado {
  label: string;
  connected: boolean;
  accounts: Conta[];
}

function CartaoDaConta({ conta, onMudou }: { conta: Conta; onMudou: () => Promise<unknown> }) {
  const t = useT();
  const [novoToken, setNovoToken] = useState("");
  const [ocupado, setOcupado] = useState<"token" | "desconectar" | null>(null);
  const [confirmando, setConfirmando] = useState(false);

  const trocarToken = async () => {
    setOcupado("token");
    try {
      await apiClient.post(ROTA, { token: novoToken, seller_id: conta.seller_id });
      setNovoToken("");
      toast.success(t("Token atualizado."));
      await onMudou();
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Não foi possível atualizar o token."));
    } finally {
      setOcupado(null);
    }
  };

  const desconectar = async () => {
    setOcupado("desconectar");
    try {
      await apiClient.delete(`/api/v1/channel-sessions/${conta.channel_session_id}`);
      toast.success(t("Conta desconectada."));
      await onMudou();
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Não foi possível desconectar."));
    } finally {
      setOcupado(null);
      setConfirmando(false);
    }
  };

  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="conta-de-vendedor">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{conta.display_name ?? conta.seller_id}</p>
          <p className="text-xs text-muted-foreground">
            {t("Conta")}: {conta.seller_id ?? "—"} · {conta.status ?? "—"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {conta.has_token ? (
            <Badge variant="secondary">{t("Conectado")}</Badge>
          ) : (
            <Badge variant="outline">{t("Sem token")}</Badge>
          )}
          <RenomearConexao
            channelId={conta.channel_session_id}
            currentName={conta.display_name}
            onSaved={onMudou}
          />
        </div>
      </div>

      {conta.webhook_url && (
        <div className="flex items-center gap-2">
          <code className="flex-1 overflow-x-auto rounded-md bg-muted px-2 py-1.5 text-xs">
            {conta.webhook_url}
          </code>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              await copyToClipboard(conta.webhook_url ?? "");
              toast.success(t("Copiado."));
            }}
          >
            {t("Copiar")}
          </Button>
        </div>
      )}

      <ChannelAiAccess channelId={conta.channel_session_id} />

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-[220px] flex-1 flex-col gap-1">
          <Label htmlFor={`token-${conta.channel_session_id}`} className="text-xs">
            {t("Trocar o token desta conta")}
          </Label>
          <Input
            id={`token-${conta.channel_session_id}`}
            type="password"
            value={novoToken}
            onChange={(e) => setNovoToken(e.target.value)}
            placeholder={t("gravada — preencha para trocar")}
            autoComplete="off"
          />
        </div>
        <Button
          variant="outline"
          onClick={trocarToken}
          disabled={ocupado !== null || novoToken.trim().length < 20}
        >
          {ocupado === "token" ? t("Verificando…") : t("Atualizar token")}
        </Button>
        {confirmando ? (
          <>
            <Button variant="destructive" onClick={desconectar} disabled={ocupado !== null}>
              {ocupado === "desconectar" ? t("Desconectando…") : t("Confirmar")}
            </Button>
            <Button variant="ghost" onClick={() => setConfirmando(false)} disabled={ocupado !== null}>
              {t("Cancelar")}
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={() => setConfirmando(true)} disabled={ocupado !== null}>
            {t("Desconectar")}
          </Button>
        )}
      </div>
    </Card>
  );
}

export function CanalChatDeVendedorClient() {
  const t = useT();
  const qc = useQueryClient();
  const { data: estado = null } = useQuery({
    queryKey: CHAVE,
    queryFn: async () => (await apiClient.get<{ data: Estado }>(ROTA)).data,
  });
  const [token, setToken] = useState("");
  const [sellerId, setSellerId] = useState("");
  const [apelido, setApelido] = useState("");
  const [salvando, setSalvando] = useState(false);

  const carregar = () => qc.invalidateQueries({ queryKey: CHAVE });
  const contas = estado?.accounts ?? [];
  const rotulo = estado?.label ?? t("marketplace");

  const adicionar = async () => {
    setSalvando(true);
    try {
      const corpo: Record<string, string> = { token, seller_id: sellerId.trim() };
      if (apelido.trim()) corpo.display_name = apelido.trim();
      await apiClient.post(ROTA, corpo);
      setToken("");
      setSellerId("");
      setApelido("");
      toast.success(t("Conta conectada."));
      await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Não foi possível conectar."));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="flex flex-col gap-4" data-testid="canal-chat-de-vendedor">
      <div>
        <h3 className="text-sm font-semibold">
          {t("Contas de vendedor")} · {rotulo}
        </h3>
        <p className="text-xs text-muted-foreground">
          {t(
            "Conecte quantas contas quiser. As mensagens de todas chegam ao mesmo Inbox, marcadas pela conta que recebeu, e a resposta sai pela mesma conta.",
          )}
        </p>
      </div>

      {contas.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("Nenhuma conta conectada ainda.")}</p>
      ) : (
        contas.map((c) => <CartaoDaConta key={c.channel_session_id} conta={c} onMudou={carregar} />)
      )}

      <Card className="flex flex-col gap-3 p-4">
        <h4 className="text-sm font-semibold">{t("Adicionar conta")}</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cdv-seller">{t("ID da conta de vendedor")}</Label>
            <Input id="cdv-seller" value={sellerId} onChange={(e) => setSellerId(e.target.value)} autoComplete="off" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cdv-apelido">{t("Apelido (opcional)")}</Label>
            <Input
              id="cdv-apelido"
              value={apelido}
              onChange={(e) => setApelido(e.target.value)}
              placeholder={t("ex.: Loja Centro")}
              maxLength={80}
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cdv-token">{t("Token de acesso")}</Label>
          <Input
            id="cdv-token"
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
          />
          <p className="text-xs text-muted-foreground">
            {t("A credencial é testada contra o provedor antes de ser gravada e fica guardada cifrada.")}
          </p>
        </div>
        <div>
          <Button
            onClick={adicionar}
            disabled={salvando || token.trim().length < 20 || sellerId.trim().length < 3}
          >
            {salvando ? t("Verificando…") : t("Conectar conta")}
          </Button>
        </div>
      </Card>
    </div>
  );
}
