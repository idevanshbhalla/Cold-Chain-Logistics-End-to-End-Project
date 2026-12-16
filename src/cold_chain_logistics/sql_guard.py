"""Application-layer validation for agent-generated T-SQL.

The primary security boundary is the database itself: the agent connects as
USER_FDE_RO, which can only SELECT from FDE_VIEWS.VW_ACTIVE_FLEET. This module is
defence in depth. It parses the query with a real T-SQL parser (sqlglot) instead of
checking that the text starts with "SELECT", and rejects anything that is not a
single read-only query over the one authorised view.
"""

from __future__ import annotations

from dataclasses import dataclass

import sqlglot
from sqlglot import exp
from sqlglot.errors import ParseError

ALLOWED_SCHEMA = "fde_views"
ALLOWED_TABLE = "vw_active_fleet"
MAX_QUERY_CHARS = 4000
DEFAULT_ROW_LIMIT = 50

# Functions that read external data, run code or expose server internals.
_FORBIDDEN_FUNCTIONS = {
    "openrowset", "opendatasource", "openquery", "openxml", "openjson_external",
    "xp_cmdshell", "sp_executesql", "exec", "execute",
}
_FORBIDDEN_EXPRESSIONS = (
    exp.Insert, exp.Update, exp.Delete, exp.Merge, exp.Drop, exp.Create,
    exp.Alter, exp.Command, exp.Into, exp.Grant, exp.Use, exp.Transaction,
    exp.Commit, exp.Rollback, exp.TruncateTable,
)


class UnsafeQueryError(ValueError):
    """Raised when a query is rejected. The message is safe to show the model and the user."""


@dataclass(frozen=True)
class ValidatedQuery:
    sql: str
    row_limit: int


def validate_select(sql: str, row_limit: int = DEFAULT_ROW_LIMIT) -> ValidatedQuery:
    if not isinstance(sql, str) or not sql.strip():
        raise UnsafeQueryError("Query is empty.")
    if len(sql) > MAX_QUERY_CHARS:
        raise UnsafeQueryError(f"Query exceeds {MAX_QUERY_CHARS} characters.")

    try:
        statements = [s for s in sqlglot.parse(sql, read="tsql") if s is not None]
    except ParseError as exc:
        raise UnsafeQueryError(f"Query could not be parsed as T-SQL: {exc.errors[0]['description'] if exc.errors else exc}") from exc

    if len(statements) != 1:
        raise UnsafeQueryError("Exactly one statement is allowed.")
    tree = statements[0]

    if not isinstance(tree, (exp.Select, exp.Union, exp.Intersect, exp.Except)):
        raise UnsafeQueryError("Only SELECT queries are allowed.")

    for node in tree.walk():
        if isinstance(node, _FORBIDDEN_EXPRESSIONS):
            raise UnsafeQueryError(f"{type(node).__name__.upper()} is not allowed.")
        if isinstance(node, exp.Anonymous) and node.name.lower() in _FORBIDDEN_FUNCTIONS:
            raise UnsafeQueryError(f"Function {node.name} is not allowed.")
        if isinstance(node, exp.Func) and type(node).__name__.lower() in _FORBIDDEN_FUNCTIONS:
            raise UnsafeQueryError(f"Function {type(node).__name__} is not allowed.")

    # SELECT ... INTO is parsed as an 'into' arg on Select.
    for select in tree.find_all(exp.Select):
        if select.args.get("into") is not None:
            raise UnsafeQueryError("SELECT INTO is not allowed.")

    cte_names = {cte.alias_or_name.lower() for cte in tree.find_all(exp.CTE)}

    tables = list(tree.find_all(exp.Table))
    if not tables:
        raise UnsafeQueryError("Query must read from FDE_VIEWS.VW_ACTIVE_FLEET.")
    for table in tables:
        name = (table.name or "").lower()
        schema = (table.db or "").lower()
        catalog = (table.catalog or "").lower()
        if not schema and not catalog and name in cte_names:
            continue
        if name.startswith("#"):
            raise UnsafeQueryError("Temporary tables are not allowed.")
        if catalog and catalog != "coldchaindb":
            raise UnsafeQueryError("Cross-database access is not allowed.")
        if schema != ALLOWED_SCHEMA or name != ALLOWED_TABLE:
            shown = ".".join(p for p in (table.catalog, table.db, table.name) if p)
            raise UnsafeQueryError(
                f"Access to '{shown}' is not allowed. Only FDE_VIEWS.VW_ACTIVE_FLEET may be queried."
            )

    return ValidatedQuery(sql=tree.sql(dialect="tsql"), row_limit=row_limit)
