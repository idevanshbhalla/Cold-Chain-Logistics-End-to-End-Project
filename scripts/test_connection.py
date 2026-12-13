import os
import pyodbc
from dotenv import load_dotenv

load_dotenv(override=True)

conn = pyodbc.connect(
    "DRIVER={ODBC Driver 18 for SQL Server};"
    f"SERVER={os.getenv('SQL_SERVER_HOST')},{os.getenv('SQL_SERVER_PORT')};"
    f"DATABASE={os.getenv('SQL_DATABASE')};"
    f"UID={os.getenv('SQL_ADMIN_USER')};"
    f"PWD={os.getenv('SQL_ADMIN_PASSWORD')};"
    "Encrypt=yes;TrustServerCertificate=yes;"
)

cursor = conn.cursor()
cursor.execute("SELECT COUNT(*) FROM dbo.TBL_SC_FLEET_HIST_RAW")

print("Connected successfully!")
print("Total records:", cursor.fetchone()[0])

conn.close()