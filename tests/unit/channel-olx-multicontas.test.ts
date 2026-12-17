import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ decrypt: vi.fn() }));
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: h.decrypt }));

import {
  desligarContaDeVendedor,
  patchDoDesligamento,
} from "@/lib/channels/chat-de-vendedor/desligar";
import {
  findChatDeVendedorSession,
  listChatDeVendedorSessions,
} from "@/lib/channels/chat-de-vendedor/session";

/** Query builder falso que registra os filtros e devolve `resultado`. */
function banco(resultado: { data: unknown; error: unknown }) {
  const filtros: [string, string, unknown][] = [];
  const q: Record<string, unknown> = {};
  for (const m of ["select", "order", "limit"]) q[m] = () => q;
  q.eq = (c: string, v: unknown) => (filtros.push(["eq", c, v]), q);
  q.is = (c: string, v: unknown) => (filtros.push(["is", c, v]), q);
  q.maybeSingle = async () => resultado;
  q.then = (ok: (r: unknown) => unknown) => Promise.resolve(resultado).then(ok);
  return { db: { from: () => q } as never, filtros };
}

const fetchFalso = vi.fn();
beforeEach(() => {
  h.decrypt.mockReset();
  fetchFalso.mockReset();
  vi.stubGlobal("fetch", fetchFalso);
});
afterEach(() => vi.unstubAllGlobals());

describe("multicontas — sessões", () => {
  it("lista só as ativas da organização, todas elas", async () => {
    const { db, filtros } = banco({
      data: [
        { id: "a", olx_seller_id: "s1", display_name: "A", olx_token_encrypted: "x" },
        { id: "b", olx_seller_id: "s2", display_name: "B", olx_token_encrypted: null },
      ],
      error: null,
    });
    const contas = await listChatDeVendedorSessions(db, "org-1");
    expect(contas.map((c) => c.sellerId)).toEqual(["s1", "s2"]);
    expect(contas[1]!.hasToken).toBe(false);
    expect(filtros).toContainEqual(["eq", "organization_id", "org-1"]);
    expect(filtros).toContainEqual(["is", "archived_at", null]);
  });

  it("procura a sessão pela CONTA, não só pela organização", async () => {
    const { db, filtros } = banco({ data: [], error: null });
    expect(await findChatDeVendedorSession(db, "org-1", "s9")).toBeNull();
    expect(filtros).toContainEqual(["eq", "olx_seller_id", "s9"]);
  });

  it("falha de consulta LANÇA", async () => {
    const { db } = banco({ data: null, error: { message: "boom" } });
    await expect(listChatDeVendedorSessions(db, "org-1")).rejects.toThrow(/boom/);
  });
});

describe("multicontas — desligar uma conta", () => {
  it("desfaz o webhook na conta com o token dela", async () => {
    h.decrypt.mockResolvedValue("tok");
    fetchFalso.mockResolvedValue(new Response(null, { status: 200 }));
    const { db } = banco({ data: { olx_token_encrypted: "cifrado" }, error: null });
    expect(await desligarContaDeVendedor(db, { organizationId: "o", channelSessionId: "s", apiBase: "https://x.test" })).toBe("desfeito");
    const [url, init] = fetchFalso.mock.calls[0]!;
    expect(url).toBe("https://x.test/autoservice/v1/chat");
    expect(init.method).toBe("DELETE");
    expect(init.headers.Authorization).toBe("Bearer tok");
  });

  it("sem token não chama o provedor", async () => {
    const { db } = banco({ data: { olx_token_encrypted: null }, error: null });
    expect(await desligarContaDeVendedor(db, { organizationId: "o", channelSessionId: "s" })).toBe("sem_credencial");
    expect(fetchFalso).not.toHaveBeenCalled();
  });

  it("provedor fora do ar é `falhou`, sem lançar", async () => {
    h.decrypt.mockResolvedValue("tok");
    fetchFalso.mockRejectedValue(new Error("rede"));
    const { db } = banco({ data: { olx_token_encrypted: "c" }, error: null });
    expect(await desligarContaDeVendedor(db, { organizationId: "o", channelSessionId: "s" })).toBe("falhou");
  });

  it("o patch apaga a credencial e gira a URL", () => {
    const p = patchDoDesligamento();
    expect(p.olx_token_encrypted).toBeNull();
    expect(p.webhook_path_token).toMatch(/^[0-9a-f]{32}$/);
  });
});
