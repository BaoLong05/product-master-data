using System.Data;
using Dapper;
using Npgsql;

namespace ProductMasterData.Common;

public static class DbSetup
{
    private static int _configured;

    /// <summary>Global Dapper settings; safe to call more than once.</summary>
    public static void ConfigureDapper()
    {
        if (Interlocked.Exchange(ref _configured, 1) == 1)
        {
            return;
        }

        DefaultTypeMap.MatchNamesWithUnderscores = true;
        SqlMapper.AddTypeHandler(new DateOnlyHandler());
    }

    public static bool IsUniqueViolation(this PostgresException exception, string constraintOrIndex) =>
        exception.SqlState == PostgresErrorCodes.UniqueViolation && exception.ConstraintName == constraintOrIndex;

    private sealed class DateOnlyHandler : SqlMapper.TypeHandler<DateOnly>
    {
        public override void SetValue(IDbDataParameter parameter, DateOnly value)
        {
            parameter.DbType = DbType.Date;
            parameter.Value = value;
        }

        public override DateOnly Parse(object value) => value switch
        {
            DateOnly date => date,
            DateTime dateTime => DateOnly.FromDateTime(dateTime),
            _ => throw new DataException($"Cannot convert {value.GetType()} to DateOnly."),
        };
    }
}
