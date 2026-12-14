#!/usr/bin/env bash
set -e

echo "=================================="
echo "Database Migration Runner"
echo "=================================="
echo ""

# Check for required environment variables
if [ -z "$DATABASE_URL" ] && [ -z "$POSTGRES_URL" ]; then
  echo "❌ Error: DATABASE_URL or POSTGRES_URL not set"
  echo ""
  echo "Set one of these environment variables:"
  echo "  export DATABASE_URL='postgresql://user:pass@host:5432/dbname'"
  echo "  export POSTGRES_URL='postgresql://user:pass@host:5432/dbname'"
  exit 1
fi

# Use whichever is set
DB_URL="${DATABASE_URL:-$POSTGRES_URL}"

echo "✅ Database URL configured"
echo ""

# Migration directory
MIGRATIONS_DIR="supabase/migrations"

# Get list of active migrations (not in archive folders)
MIGRATIONS=$(find "$MIGRATIONS_DIR" -maxdepth 1 -name "*.sql" -type f | sort)

if [ -z "$MIGRATIONS" ]; then
  echo "❌ No migrations found in $MIGRATIONS_DIR"
  exit 1
fi

echo "Found migrations:"
echo "$MIGRATIONS" | while read -r file; do
  echo "  - $(basename "$file")"
done
echo ""

# Run migrations in order
echo "Running migrations..."
echo ""

SUCCESS=0
FAILED=0
SKIPPED=0

# Serialize direct runs. An existing Supabase namespace is authoritative:
# a broken or unreadable Supabase ledger must never fall back to public.
run_qa_submission_guard() {
  local sql readback
  sql=$(<"$1") || return 1
  readback=$(<"$(dirname "$0")/supabase/qa-submission-guard-readback.sql") || return 1
  psql "$DB_URL" -X -qAt -v ON_ERROR_STOP=1 -v VERBOSITY=terse \
    --single-transaction -v "source=$sql" -f - <<SQL
select pg_advisory_xact_lock(20261212234131) as guard_lock \gset
select to_regnamespace('supabase_migrations') is not null as use_supabase \gset
\if :use_supabase
  select exists (
    select 1 from supabase_migrations.schema_migrations
    where version = '20261212234131' or name = 'skip_qa_application_submission'
  ) as recorded \gset
\else
  select exists (
    select 1 from public.schema_migrations
    where version = '20261212234131' or starts_with(version, '20261212234131_')
  ) as recorded \gset
\endif
\if :recorded
  \echo skipped
\else
  -- Shell command substitution strips trailing newlines. This is the
  -- exact statement digest stored by the original Supabase installation.
  select encode(sha256(convert_to(:'source', 'UTF8')), 'hex') =
    '3c7547564199606e41e3187b84cb24a4ed18af1df9cbd4b3d345a510a58c61cb' as reviewed \gset
  \if :reviewed
    $sql
    \if :use_supabase
      insert into supabase_migrations.schema_migrations (version, name, statements)
        values ('20261212234131', 'skip_qa_application_submission', array[:'source']);
    \else
      insert into public.schema_migrations (version, description)
        values ('20261212234131_skip_qa_application_submission', 'Applied via run-migrations.sh');
    \endif
  \else
    do \$\$ begin raise exception 'Unexpected admissions guard source'; end \$\$;
  \endif
  \echo installed
\endif
\if :use_supabase
  select count(*) = 1 and count(*) filter (
    where version = '20261212234131' and name = 'skip_qa_application_submission'
      and cardinality(statements) > 0
  ) = 1 as verified
  from supabase_migrations.schema_migrations
  where version = '20261212234131' or name = 'skip_qa_application_submission' \gset
\else
  select count(*) = 1 and count(description) filter (
    where version = '20261212234131_skip_qa_application_submission'
  ) = 1 as verified
  from public.schema_migrations
  where version = '20261212234131' or starts_with(version, '20261212234131_') \gset
\endif
\if :verified
  do \$\$ begin
    if not ($readback) then
      raise exception 'Admissions guard trigger readback failed';
    end if;
  end \$\$;
\else
  do \$\$ begin raise exception 'Admissions guard ledger readback failed'; end \$\$;
\endif
SQL
}

for migration in $MIGRATIONS; do
  filename=$(basename "$migration")
  migration_name="${filename%.sql}"
  
  echo "📋 Processing: $filename"

  if [[ "$migration_name" == 20261212234131_skip_qa_application_submission ]]; then
    if ! result=$(run_qa_submission_guard "$migration"); then
      echo "❌ Migration failed: $filename" >&2
      exit 1
    fi
    case "$result" in
      skipped) ((++SKIPPED)); echo "   Already applied, verified" ;;
      installed) ((++SUCCESS)); echo "   ✅ Success" ;;
      *) echo "Unexpected admissions migration result" >&2; exit 1 ;;
    esac
    continue
  fi
  
  # Check if migration was already applied
  APPLIED=$(psql "$DB_URL" -t -c "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = '$migration_name');" 2>/dev/null || echo "f")
  
  if [ "$APPLIED" = " t" ]; then
    echo "   ⏭️  Already applied, skipping"
    ((++SKIPPED))
    echo ""
    continue
  fi
  
  # Keep the original psql options for legacy scripts that manage their
  # own error handling. Let psql report failures directly to the caller.
  if ! psql "$DB_URL" -f "$migration"; then
    ((++FAILED))
    echo "❌ Migration failed: $filename"
    echo "Fix the error and run again"
    exit 1
  fi
  psql "$DB_URL" -c "INSERT INTO schema_migrations (version, description) VALUES ('$migration_name', 'Applied via run-migrations.sh') ON CONFLICT (version) DO NOTHING;" >/dev/null 2>&1 || true
  ((++SUCCESS))
  echo "   ✅ Success"
  
  echo ""
done

# Summary
echo "=================================="
echo "Migration Summary"
echo "=================================="
echo "✅ Successful: $SUCCESS"
echo "⏭️  Skipped: $SKIPPED"
echo "❌ Failed: $FAILED"
echo ""

if [ $FAILED -eq 0 ]; then
  echo "🎉 All migrations completed successfully!"
  exit 0
else
  echo "❌ Some migrations failed"
  exit 1
fi
