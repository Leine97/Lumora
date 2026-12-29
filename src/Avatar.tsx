import { useState } from "react";
import type { Session } from "./client";

export function Avatar({
  s,
  id,
  name,
  tag,
}: {
  s: Session;
  id?: string;
  name?: string;
  tag?: string;
}) {
  const [failed, fail] = useState("");
  const url =
    !s.demo && id && s.media
      ? s.media +
        "/UserImage?userId=" +
        encodeURIComponent(id) +
        (tag ? "&tag=" + encodeURIComponent(tag) : "")
      : "";
  return (
    <span className="avatar" aria-hidden="true">
      {url && failed !== url ? (
        <img
          key={url}
          alt=""
          src={url}
          loading="lazy"
          decoding="async"
          onError={() => fail(url)}
        />
      ) : (
        Array.from(name?.trim() || "?")[0]
      )}
    </span>
  );
}
