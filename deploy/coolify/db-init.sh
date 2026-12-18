#!/bin/sh
# Prepara o banco do DeskcommCRM no Supabase local (equivalente aos passos 7 e 8
# do hostgator-setup-kit/install.sh, adaptado para rodar num container).
#
#   1. extensões que o baseline exige
#   2. baseline.sql (banco novo = aplica; banco existente = reaplica tolerante)
#   3. primeiro dono (cria no Auth + promove a admin da org e da plataforma)
#   4. chaves de cifra em private.app_secrets
#
# Idempotente: roda a cada implantação e não estraga um banco já pronto.
set -eu

log() { printf '[db-init] %s\n' "$*"; }
psqlq() { psql "$PGURL" -v ON_ERROR_STOP=1 -qtA "$@"; }

log "aguardando o banco aceitar conexões"
i=0
until psqlq -c 'select 1' >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -gt 60 ] && { log "banco não respondeu"; exit 1; }
  sleep 2
done

log "aguardando o schema do Storage (criado pelo serviço de Storage)"
i=0
until [ "$(psqlq -c "select 1 from information_schema.tables where table_schema='storage' and table_name='buckets'" 2>/dev/null)" = "1" ]; do
  i=$((i + 1)); [ "$i" -gt 90 ] && { log "schema storage não apareceu"; exit 1; }
  sleep 2
done

log "extensões"
psqlq -c "create extension if not exists vector with schema public;
          create extension if not exists citext with schema public;
          create extension if not exists pg_trgm with schema public;" >/dev/null

tem_schema="$(psqlq -c "select 1 from information_schema.tables where table_schema='public' and table_name='organizations' limit 1" || true)"

if [ "$tem_schema" = "1" ]; then
  log "schema já existe — reaplicando em modo tolerante (erros 'já existe' são esperados)"
  psql "$PGURL" -q -f /init/baseline.sql >/tmp/baseline.log 2>&1 || true
  log "reaplicado ($(grep -c 'ERROR' /tmp/baseline.log || true) avisos esperados)"
else
  log "banco novo — aplicando baseline.sql (pode levar alguns minutos)"
  if ! psql "$PGURL" -v ON_ERROR_STOP=1 -q -f /init/baseline.sql >/tmp/baseline.log 2>&1; then
    tail -20 /tmp/baseline.log
    log "baseline falhou"
    exit 1
  fi
fi
log "tabelas no public: $(psqlq -c "select count(*) from information_schema.tables where table_schema='public'")"

log "criando o dono no Auth ($OWNER_EMAIL)"
body=$(printf '{"email":"%s","password":"%s","email_confirm":true,"user_metadata":{"locale":"pt-BR"}}' "$OWNER_EMAIL" "$OWNER_PASSWORD")
wget -q -O /dev/null \
  --header "apikey: $SERVICE_ROLE_KEY" \
  --header "Authorization: Bearer $SERVICE_ROLE_KEY" \
  --header "Content-Type: application/json" \
  --post-data "$body" "$AUTH_URL/admin/users" 2>/dev/null || log "(dono já existia no Auth)"

log "promovendo o dono"
psql "$PGURL" -v ON_ERROR_STOP=1 -q -v email="$OWNER_EMAIL" <<'SQL'
select set_config('deskcomm.owner_email', :'email', false);
do $$
declare v_org uuid; v_uid uuid; v_email text := current_setting('deskcomm.owner_email');
begin
  select id into v_uid from auth.users where email = v_email;
  if v_uid is null then
    raise exception 'usuário % não encontrado no auth.users', v_email;
  end if;
  select id into v_org from public.organizations where slug = 'minha-empresa';
  if v_org is null then
    insert into public.organizations (slug, display_name, legal_name, locale, created_by)
    values ('minha-empresa', 'Minha Empresa', 'Minha Empresa', 'pt-BR', v_uid)
    returning id into v_org;
  end if;
  insert into public.user_organizations (user_id, organization_id, role, accepted_at)
  values (v_uid, v_org, 'admin', now())
  on conflict (user_id, organization_id) do update set role = 'admin', revoked_at = null;
  if not exists (select 1 from public.platform_admins where user_id = v_uid and revoked_at is null) then
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason)
    values (v_uid, v_uid, 'full', false, 'Bootstrap inicial do self-host (Coolify)');
  end if;
end $$;
SQL

log "chaves de cifra"
psql "$PGURL" -v ON_ERROR_STOP=1 -q -v k="$NUVEMSHOP_OAUTH_ENCRYPTION_KEY" -v c="$CPF_ENCRYPTION_KEY" <<'SQL'
insert into private.app_secrets (name, value) values ('nuvemshop_oauth_key', :'k')
  on conflict (name) do update set value = excluded.value, updated_at = now();
insert into private.app_secrets (name, value) values ('cpf_key', :'c')
  on conflict (name) do update set value = excluded.value, updated_at = now();
SQL

log "pronto"
