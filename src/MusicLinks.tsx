import type { Item, Session } from "./client";
import { list } from "./client";
import { tr } from "./i18n";
export function Artists({
  s,
  item,
  open,
  warn,
}: {
  s: Session;
  item: Item;
  open: (i: Item) => void;
  warn: (e: unknown) => void;
}) {
  const album = item.Type === "MusicAlbum";
  const refs =
    (album && item.AlbumArtists?.length
      ? item.AlbumArtists
      : item.ArtistItems) || [];
  const credits = refs.length
    ? refs
    : (album && item.AlbumArtist
        ? [item.AlbumArtist]
        : item.Artists?.length
          ? item.Artists
          : [item.AlbumArtist]
      )
        .filter(Boolean)
        .map((Name) => ({ Name: Name!, Id: "" }));
  async function visit(name: string, id: string) {
    try {
      if (!id) {
        const matches = await list(s, "/Artists", {
          searchTerm: name,
          limit: 40,
          parentId: item.musicLibraryId || undefined,
        });
        const found = matches.items.find(
          (x) => x.Name.toLocaleLowerCase() === name.toLocaleLowerCase(),
        );
        if (!found) throw tr("Artist unavailable");
        id = found.Id;
      }
      open({
        Type: "MusicArtist",
        Name: name,
        Id: id,
        musicLibraryId: item.musicLibraryId,
      });
    } catch (e) {
      warn(e);
    }
  }
  return (
    <span className="artistLinks">
      {credits.map(({ Name, Id }, n) => (
        <span key={Id || Name + n}>
          {n > 0 ? ", " : ""}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void visit(Name, Id);
            }}
          >
            {Name}
          </button>
        </span>
      ))}
    </span>
  );
}
export const albumOf = (i: Item): Item => ({
  Id: i.AlbumId!,
  Type: "MusicAlbum",
  Name: i.Album || i.Name,
  AlbumArtist: i.AlbumArtist,
  AlbumArtists: i.AlbumArtists,
  ArtistItems: i.ArtistItems,
  musicLibraryId: i.musicLibraryId,
  ProductionYear: i.ProductionYear,
});
