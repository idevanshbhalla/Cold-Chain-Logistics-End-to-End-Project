import pytest

from src.cold_chain_logistics.sql_guard import UnsafeQueryError, validate_select

ALLOWED = [
    "SELECT TOP 5 * FROM FDE_VIEWS.VW_ACTIVE_FLEET",
    "select Risk_Classification, count(*) from fde_views.vw_active_fleet group by Risk_Classification",
    "WITH h AS (SELECT * FROM FDE_VIEWS.VW_ACTIVE_FLEET WHERE Risk_Classification = 'High Risk') SELECT TOP 3 * FROM h",
    "SELECT TOP 5 [Timestamp], Latitude FROM FDE_VIEWS.VW_ACTIVE_FLEET WHERE Latitude BETWEEN 33.3 AND 34.3 "
    "ORDER BY [Timestamp] DESC",
    "SELECT * FROM ColdChainDB.FDE_VIEWS.VW_ACTIVE_FLEET",
]

REJECTED = {
    "multiple statements": "SELECT * FROM FDE_VIEWS.VW_ACTIVE_FLEET; DROP TABLE x",
    "select into temp": "SELECT * INTO #t FROM FDE_VIEWS.VW_ACTIVE_FLEET",
    "select into table": "SELECT * INTO dbo.copy FROM FDE_VIEWS.VW_ACTIVE_FLEET",
    "raw legacy table": "SELECT * FROM dbo.TBL_SC_FLEET_HIST_RAW",
    "system catalog": "SELECT * FROM sys.tables",
    "subquery on system catalog": "SELECT (SELECT TOP 1 name FROM sys.objects) FROM FDE_VIEWS.VW_ACTIVE_FLEET",
    "union with raw table": "SELECT * FROM FDE_VIEWS.VW_ACTIVE_FLEET UNION SELECT * FROM dbo.TBL_SC_FLEET_HIST_RAW",
    "delete": "DELETE FROM FDE_VIEWS.VW_ACTIVE_FLEET",
    "update": "UPDATE FDE_VIEWS.VW_ACTIVE_FLEET SET Latitude = 0",
    "insert": "INSERT INTO FDE_VIEWS.VW_ACTIVE_FLEET (Latitude) VALUES (1)",
    "drop": "DROP VIEW FDE_VIEWS.VW_ACTIVE_FLEET",
    "exec": "EXEC xp_cmdshell 'dir'",
    "openrowset": "SELECT * FROM OPENROWSET('SQLNCLI', 'x', 'select 1')",
    "cross database": "SELECT * FROM master.FDE_VIEWS.VW_ACTIVE_FLEET",
    "unqualified view": "SELECT * FROM VW_ACTIVE_FLEET",
    "no table": "SELECT 1",
    "empty": "   ",
    "grant": "GRANT SELECT ON dbo.TBL_SC_FLEET_HIST_RAW TO public",
    "too long": "SELECT * FROM FDE_VIEWS.VW_ACTIVE_FLEET WHERE " + " OR ".join(["Latitude = 1"] * 500),
}


@pytest.mark.parametrize("sql", ALLOWED)
def test_allowed_queries_pass(sql):
    assert validate_select(sql).sql


@pytest.mark.parametrize("name,sql", list(REJECTED.items()), ids=list(REJECTED))
def test_unsafe_queries_rejected(name, sql):
    with pytest.raises(UnsafeQueryError):
        validate_select(sql)


def test_cte_name_cannot_shadow_real_table():
    sql = "WITH x AS (SELECT * FROM FDE_VIEWS.VW_ACTIVE_FLEET) SELECT * FROM dbo.x"
    with pytest.raises(UnsafeQueryError):
        validate_select(sql)
