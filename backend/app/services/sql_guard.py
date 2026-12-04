"""Static checks applied to SQL Practice statements before they reach PostgreSQL.

This is the first of several layers. The others are enforced by the database
itself, so a statement that slips past this module still cannot do harm:

1. this guard: one statement, allow-listed statement types, blocked functions;
2. the ``qa_sql_practice`` role: no DDL, no access to secret tables, read-only
   access to roles, permissions, settings and audit logs;
3. per-transaction ``statement_timeout`` / ``lock_timeout`` and ``READ ONLY``
   transactions for read statements;
4. row limits: SELECT results are read through a server-side cursor, so a huge
   result is never loaded into memory.

The tokenizer understands comments, string literals (including ``E''`` and
dollar quoting) and quoted identifiers, so keywords inside them are ignored.
"""

import re
from dataclasses import dataclass, field

from app.core.errors import AppError

MAX_SQL_LENGTH = 20_000

READ_STATEMENTS = {"select", "with", "values", "table", "explain", "show"}
WRITE_STATEMENTS = {"insert", "update", "delete", "merge"}

BLOCKED_STATEMENTS: dict[str, str] = {
    **dict.fromkeys(
        [
            "create",
            "alter",
            "drop",
            "truncate",
            "comment",
            "grant",
            "revoke",
            "reindex",
            "cluster",
            "vacuum",
            "analyze",
            "analyse",
            "refresh",
            "security",
            "import",
        ],
        "schema changes and administrative commands are blocked",
    ),
    **dict.fromkeys(
        ["begin", "start", "commit", "end", "rollback", "abort", "savepoint", "release", "prepare"],
        "every run is its own transaction, so transaction control is not available",
    ),
    **dict.fromkeys(
        ["set", "reset", "discard", "load", "listen", "unlisten", "notify", "lock"],
        "session settings and explicit locks are blocked",
    ),
    **dict.fromkeys(
        ["copy", "do", "call", "execute", "deallocate", "declare", "fetch", "move", "close", "checkpoint"],
        "procedural and server commands are blocked",
    ),
}

# Functions that could change server settings, read server files, signal other
# sessions or hold locks beyond the statement.
BLOCKED_FUNCTIONS = {
    "set_config",
    "pg_terminate_backend",
    "pg_cancel_backend",
    "pg_reload_conf",
    "pg_rotate_logfile",
    "pg_read_file",
    "pg_read_binary_file",
    "pg_stat_file",
    "pg_notify",
    "pg_switch_wal",
    "pg_promote",
    "query_to_xml",
    "query_to_xmlschema",
    "query_to_xml_and_xmlschema",
    "cursor_to_xml",
    "cursor_to_xmlschema",
}
BLOCKED_FUNCTION_PREFIXES = (
    "pg_ls_",
    "pg_advisory",
    "pg_try_advisory",
    "pg_create_",
    "pg_drop_",
    "pg_logical_",
    "pg_replication_",
    "pg_backup_",
    "pg_stat_reset",
    "lo_",
    "dblink",
)


@dataclass
class Token:
    kind: str  # word | quoted_ident | string | number | punct | semicolon
    value: str
    start: int = 0
    end: int = 0


@dataclass
class Analysis:
    statement_type: str  # SELECT, INSERT, ... (upper case)
    is_write: bool
    has_where: bool
    # The statement without leading/trailing comments or a trailing semicolon, and where it
    # starts in the submitted text (to map PostgreSQL error positions back to the editor).
    sql: str = ""
    offset: int = 0
    words: list[str] = field(default_factory=list)


class SqlRejectedError(AppError):
    status_code = 422
    code = "SQL_REJECTED"


_WORD = re.compile(r"[A-Za-z_\u0080-￿][A-Za-z0-9_$\u0080-￿]*")
_NUMBER = re.compile(r"\d+(\.\d*)?([eE][+-]?\d+)?|\.\d+([eE][+-]?\d+)?")
_DOLLAR_TAG = re.compile(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$")


def tokenize(sql: str) -> list[Token]:
    """Split SQL into tokens (with their positions), dropping whitespace and comments.

    Raises ``SqlRejectedError`` for an unterminated comment, string or identifier.
    """
    tokens: list[Token] = []
    i, n = 0, len(sql)

    def add(kind: str, value: str, start: int, end: int) -> int:
        tokens.append(Token(kind, value, start, end))
        return end

    while i < n:
        ch = sql[i]
        if ch.isspace():
            i += 1
        elif sql.startswith("--", i):
            end = sql.find("\n", i)
            i = n if end == -1 else end + 1
        elif sql.startswith("/*", i):
            depth, j = 1, i + 2
            while j < n and depth:
                if sql.startswith("/*", j):
                    depth, j = depth + 1, j + 2
                elif sql.startswith("*/", j):
                    depth, j = depth - 1, j + 2
                else:
                    j += 1
            if depth:
                raise _unterminated("comment")
            i = j
        elif ch == "'" or (ch in "eE" and sql.startswith("'", i + 1)):
            backslash_escapes = ch != "'"
            j = i + (1 if ch == "'" else 2)
            content_start = j
            while True:
                if j >= n:
                    raise _unterminated("string literal")
                if backslash_escapes and sql[j] == "\\":
                    j += 2
                elif sql[j] == "'":
                    if not sql.startswith("''", j):
                        break
                    j += 2
                else:
                    j += 1
            i = add("string", sql[content_start:j], i, j + 1)
        elif ch == '"':
            j = i + 1
            while True:
                j = sql.find('"', j)
                if j == -1:
                    raise _unterminated("quoted identifier")
                if not sql.startswith('""', j):
                    break
                j += 2
            i = add("quoted_ident", sql[i + 1 : j].replace('""', '"'), i, j + 1)
        elif ch == "$" and (match := _DOLLAR_TAG.match(sql, i)):
            tag = match.group(0)
            j = sql.find(tag, match.end())
            if j == -1:
                raise _unterminated("dollar-quoted string")
            i = add("string", sql[match.end() : j], i, j + len(tag))
        elif match := _WORD.match(sql, i):
            i = add("word", match.group(0).lower(), i, match.end())
        elif (ch.isdigit() or ch == ".") and (match := _NUMBER.match(sql, i)):
            i = add("number", match.group(0), i, match.end())
        else:
            i = add("semicolon" if ch == ";" else "punct", ch, i, i + 1)
    return tokens


def _unterminated(what: str) -> SqlRejectedError:
    return SqlRejectedError(f"Unterminated {what}.", code="SQL_SYNTAX_ERROR")


def _split_statements(tokens: list[Token]) -> list[list[Token]]:
    statements: list[list[Token]] = [[]]
    for token in tokens:
        if token.kind == "semicolon":
            statements.append([])
        else:
            statements[-1].append(token)
    return [statement for statement in statements if statement]


def _first_keyword(tokens: list[Token]) -> str | None:
    for token in tokens:
        if token.kind == "punct" and token.value == "(":
            continue  # e.g. (SELECT 1) UNION (SELECT 2)
        return token.value if token.kind == "word" else None
    return None


def _write_keywords(tokens: list[Token]) -> set[str]:
    """INSERT/UPDATE/DELETE/MERGE used as statements anywhere (e.g. in a CTE).

    ``FOR UPDATE`` / ``FOR NO KEY UPDATE`` locking clauses are not writes.
    """
    found: set[str] = set()
    for index, token in enumerate(tokens):
        if token.kind != "word" or token.value not in WRITE_STATEMENTS:
            continue
        previous = tokens[index - 1].value if index else ""
        if token.value == "update" and previous in {"for", "key"}:
            continue
        # ON CONFLICT ... DO UPDATE belongs to an INSERT that is already a write.
        if token.value == "update" and previous == "do":
            continue
        found.add(token.value)
    return found


def _blocked_function(tokens: list[Token]) -> str | None:
    for index, token in enumerate(tokens[:-1]):
        if token.kind != "word":
            continue
        following = tokens[index + 1]
        if following.kind == "punct" and following.value == "(":
            name = token.value
            if name in BLOCKED_FUNCTIONS or name.startswith(BLOCKED_FUNCTION_PREFIXES):
                return name
    return None


def analyze(sql: str) -> Analysis:
    """Validate one SQL Practice statement and describe it.

    Raises ``SqlRejectedError`` (HTTP 422) with a specific ``code`` when the
    statement is not allowed.
    """
    if len(sql) > MAX_SQL_LENGTH:
        raise SqlRejectedError(
            f"The statement is longer than {MAX_SQL_LENGTH} characters.", code="SQL_TOO_LONG"
        )
    statements = _split_statements(tokenize(sql))
    if not statements:
        raise SqlRejectedError("Enter a SQL statement to run.", code="EMPTY_QUERY")
    if len(statements) > 1:
        raise SqlRejectedError(
            "Run one statement at a time. Remove the extra statements after the first semicolon.",
            code="MULTIPLE_STATEMENTS",
            details=[{"field": "sql", "message": f"Found {len(statements)} statements"}],
        )
    tokens = statements[0]
    keyword = _first_keyword(tokens)
    if keyword is None:
        raise SqlRejectedError("The statement must start with a SQL keyword.", code="SQL_SYNTAX_ERROR")
    if keyword in BLOCKED_STATEMENTS:
        raise SqlRejectedError(
            f"{keyword.upper()} is not allowed in SQL Practice: {BLOCKED_STATEMENTS[keyword]}.",
            code="STATEMENT_NOT_ALLOWED",
            details=[{"field": "sql", "message": keyword.upper(), "type": "statement"}],
        )
    if keyword not in READ_STATEMENTS and keyword not in WRITE_STATEMENTS:
        raise SqlRejectedError(
            f"'{keyword.upper()}' is not a supported statement. Use SELECT, WITH, INSERT, UPDATE, "
            "DELETE, MERGE, EXPLAIN, VALUES, TABLE or SHOW.",
            code="STATEMENT_NOT_ALLOWED",
            details=[{"field": "sql", "message": keyword.upper(), "type": "statement"}],
        )
    if function := _blocked_function(tokens):
        raise SqlRejectedError(
            f"The function {function}() is not allowed in SQL Practice.",
            code="FUNCTION_NOT_ALLOWED",
            details=[{"field": "sql", "message": function, "type": "function"}],
        )

    words = [token.value for token in tokens if token.kind == "word"]
    is_write = keyword in WRITE_STATEMENTS or bool(_write_keywords(tokens))
    return Analysis(
        statement_type=keyword.upper(),
        is_write=is_write,
        has_where="where" in words,
        sql=sql[tokens[0].start : tokens[-1].end],
        offset=tokens[0].start,
        words=words,
    )


def is_full_table_write(analysis: Analysis) -> bool:
    """UPDATE or DELETE without any WHERE clause: changes every row of the table."""
    return analysis.statement_type in {"UPDATE", "DELETE"} and not analysis.has_where
