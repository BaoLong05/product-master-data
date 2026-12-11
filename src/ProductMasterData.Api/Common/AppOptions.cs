namespace ProductMasterData.Common;

public sealed class PhotoOptions
{
    public const string Section = "Photos";

    /// <summary>Folder where item photos are stored, e.g. D:\ProductPhotos.</summary>
    public string Root { get; set; } = "";

    /// <summary>Only folders inside this one may be scanned for old Drive photos.</summary>
    public string ImportRoot { get; set; } = "";

    public long MaxUploadBytes { get; set; } = 25 * 1024 * 1024;
}

public sealed class ImportOptions
{
    public const string Section = "Imports";

    public long MaxWorkbookBytes { get; set; } = 60 * 1024 * 1024;

    public int MaxRows { get; set; } = 100_000;
}
