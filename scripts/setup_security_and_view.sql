USE ColdChainDB;


GO
IF NOT EXISTS (SELECT 1
               FROM   sys.schemas
               WHERE  name = N'FDE_VIEWS')
    BEGIN
        EXECUTE ('CREATE SCHEMA FDE_VIEWS');
    END


GO
CREATE OR ALTER VIEW FDE_VIEWS.VW_ACTIVE_FLEET
AS
SELECT TS_UTC AS [Timestamp],
       V_LAT AS [Latitude],
       V_LON AS [Longitude],
       CAST (IOT_TEMP_VAL_C AS FLOAT) AS [Current_Temperature_C],
       CGO_COND_CD AS [Cargo_Condition_Code],
       RISK_CLS_TXT AS [Risk_Classification],
       DELAY_PROB_DEC AS [Delay_Probability],
       PRT_CNG_LVL AS [Port_Congestion_Level],
       RT_RSK_IDX AS [Route_Risk_Index]
FROM   dbo.TBL_SC_FLEET_HIST_RAW;


GO
IF NOT EXISTS (SELECT 1
               FROM   sys.server_principals
               WHERE  name = N'USER_FDE_RO')
    BEGIN
        -- Replace the placeholder with SQL_AGENT_PASSWORD from .env before running.
        -- Never commit a real password to git.
        CREATE LOGIN USER_FDE_RO
            WITH PASSWORD = N'<SQL_AGENT_PASSWORD_FROM_ENV>', DEFAULT_DATABASE = ColdChainDB, CHECK_POLICY = ON;
    END


GO
-- Land the agent in ColdChainDB (not master) when no database is given.
ALTER LOGIN USER_FDE_RO WITH DEFAULT_DATABASE = ColdChainDB;


GO
USE ColdChainDB;


GO
IF NOT EXISTS (SELECT 1
               FROM   sys.database_principals
               WHERE  name = N'USER_FDE_RO')
    BEGIN
        CREATE USER USER_FDE_RO FOR LOGIN USER_FDE_RO;
    END


GO
GRANT SELECT
    ON OBJECT::FDE_VIEWS.VW_ACTIVE_FLEET TO USER_FDE_RO;

DENY SELECT
    ON OBJECT::dbo.TBL_SC_FLEET_HIST_RAW TO USER_FDE_RO;


GO
DENY INSERT, UPDATE, DELETE TO USER_FDE_RO;