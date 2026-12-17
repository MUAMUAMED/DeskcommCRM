/**
 * Desligar UMA conta de vendedor (multicontas).
 *
 * Conectar registrou, na conta da OLX, a URL de webhook desta conexão. Excluir
 * ou arquivar a conexão gira o token do path (a URL antiga vira 404) — e, sem
 * desfazer o registro, a OLX continuaria entregando para sempre numa URL morta.
 * A documentação pública descreve o par: `DELETE {api}/autoservice/v1/chat`
 * com o Bearer da conta.
 *
 * Best-effort, no mesmo padrão dos outros canais na rota de exclusão: OLX fora
 * do ar ou token já revogado vão para o desfecho (auditoria) e NÃO impedem a
 * exclusão que o operador pediu.
 *
 * Mora aqui (e não na rota) porque só este módulo pode nomear o provider e as
 * colunas dele (`lint:channels`).
 */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

import { CHANNEL_PROVIDER_OLX } from "../capabilities";
import { urlDoRegistroDeWebhook } from "./validate-credentials";

/** O provider deste canal, com nome neutro para a rota de exclusão comparar. */
export const CHAT_DE_VENDEDOR_PROVIDER = CHANNEL_PROVIDER_OLX;

export type DesfechoDoDesligamento = "desfeito" | "sem_credencial" | "falhou";

export async function desligarContaDeVendedor(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string; apiBase?: string },
): Promise<DesfechoDoDesligamento> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select("olx_token_encrypted")
    .eq("organization_id", input.organizationId)
    .eq("id", input.channelSessionId)
    .maybeSingle();
  if (error) return "falhou";

  const cifrado = (data as { olx_token_encrypted?: unknown } | null)?.olx_token_encrypted;
  if (!cifrado) return "sem_credencial";
  const token = await decryptWebhookSecret(admin, cifrado as string);
  if (!token) return "sem_credencial";

  try {
    const r = await fetch(urlDoRegistroDeWebhook(input.apiBase), {
      method: "DELETE",
      headers: { Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(15_000),
    });
    // 400 = "conta não existe" na doc: nada a desfazer do lado de lá.
    return r.ok || r.status === 400 ? "desfeito" : "falhou";
  } catch {
    return "falhou";
  }
}

/**
 * O que a linha perde ao ser desligada: a credencial some e a URL do webhook
 * muda. Gravado pelo service role, como a credencial do canal oficial.
 */
export function patchDoDesligamento(): Record<string, unknown> {
  return {
    olx_token_encrypted: null,
    webhook_path_token: randomUUID().replace(/-/g, ""),
  };
}
