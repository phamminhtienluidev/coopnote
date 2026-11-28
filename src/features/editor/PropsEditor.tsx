import { useState } from "react";
import { Link2, Plus, X } from "lucide-react";
import type { PropValue } from "@/lib/types";

interface Props {
  props: Record<string, PropValue>;
  onSet: (key: string, value: string) => void;
  onRemove: (key: string) => void;
  /** Bấm chip trong prop `links` → mở note đích. */
  onOpenLink?: (target: string) => void;
  /** File không sửa được (ngoài dialect) → chỉ hiển thị. */
  readOnly?: boolean;
  /** Chưa có prop nào → hiển thị gọn (không khung, không tiêu đề). */
  bare?: boolean;
}

function splitTags(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

const inputStyle: React.CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--border)",
  borderRadius: "var(--r-sm)",
  background: "var(--bg)",
  color: "var(--fg)",
  fontSize: 12.5,
};

/**
 * Khối Properties kiểu Obsidian: sửa giá trị tại chỗ, thêm/xoá thuộc tính,
 * tags hiển thị thành chip bấm × để bỏ từng tag.
 */
export function PropsEditor({
  props,
  onSet,
  onRemove,
  onOpenLink,
  readOnly = false,
  bare = false,
}: Props) {
  const [editing, setEditing] = useState<{ key: string; draft: string } | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [newValue, setNewValue] = useState("");
  const [tagDraft, setTagDraft] = useState<Record<string, string>>({});

  const entries: Array<[string, string]> = Object.entries(props).map(([key, raw]) => [
    key,
    Array.isArray(raw) ? raw.join(", ") : raw,
  ]);

  const commitValue = () => {
    if (!editing) return;
    const key = editing.key;
    const value = editing.draft.trim();
    setEditing(null);
    const before = props[key];
    const beforeText = Array.isArray(before) ? before.join(", ") : (before ?? "");
    if (beforeText !== value) onSet(key, value);
  };

  const commitNew = () => {
    if (newKey === null) return;
    const key = newKey.trim();
    if (!key) {
      setNewKey(null);
      setNewValue("");
      return;
    }
    const value = newValue.trim();
    setNewKey(null);
    setNewValue("");
    onSet(key, value);
  };

  return (
    <section
      className={bare ? "props-editor props-editor--bare" : "props-editor"}
      aria-label="Thuộc tính ghi chú"
    >
      {bare ? null : <div className="props-title">Thuộc tính</div>}

      {entries.map(([key, value]) => {
        const isLinks = key === "links";
        const isList = key === "tags" || isLinks;
        const tags = isList ? splitTags(value) : [];
        return (
          <div className="prop-row" key={key}>
            <div className="prop-key" title={key}>
              {isLinks ? (
                <Link2 size={11} aria-hidden="true" style={{ marginRight: 4, verticalAlign: "-1px" }} />
              ) : null}
              {key}
            </div>

            <div className="prop-value">
              {isList ? (
                <>
                  {tags.map((tag) => (
                    <span className="prop-tag" key={tag}>
                      {isLinks ? (
                        <button
                          type="button"
                          className="prop-link"
                          title={`Mở ${tag}`}
                          onClick={() => onOpenLink?.(tag)}
                        >
                          {tag}
                        </button>
                      ) : (
                        tag
                      )}
                      {readOnly ? null : (
                        <button
                          type="button"
                          aria-label={`Bỏ tag ${tag}`}
                          title={`Bỏ tag ${tag}`}
                          onClick={() =>
                            onSet(
                              key,
                              tags.filter((item) => item !== tag).join(", "),
                            )
                          }
                        >
                          <X size={10} aria-hidden="true" />
                        </button>
                      )}
                    </span>
                  ))}
                  {readOnly ? null : (
                    <input
                      className="prop-tag-input"
                      value={tagDraft[key] ?? ""}
                      placeholder={isLinks ? "+ liên kết" : "+ tag"}
                      aria-label={`Thêm tag cho ${key}`}
                      onChange={(e) =>
                        setTagDraft((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const tag = (tagDraft[key] ?? "").trim();
                          if (!tag) return;
                          if (!tags.includes(tag)) onSet(key, [...tags, tag].join(", "));
                          setTagDraft((prev) => ({ ...prev, [key]: "" }));
                        } else if (e.key === "Escape") {
                          setTagDraft((prev) => ({ ...prev, [key]: "" }));
                        }
                      }}
                    />
                  )}
                </>
              ) : editing?.key === key ? (
                <input
                  autoFocus
                  value={editing.draft}
                  aria-label={`Giá trị ${key}`}
                  style={{ ...inputStyle, width: "100%", maxWidth: 420 }}
                  onChange={(e) => setEditing({ key, draft: e.target.value })}
                  onBlur={commitValue}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitValue();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setEditing(null);
                    }
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="prop-value-btn"
                  onClick={() => {
                    if (readOnly) return;
                    setEditing({ key, draft: value });
                  }}
                  title={readOnly ? value : "Bấm để sửa"}
                >
                  {value || <span style={{ opacity: 0.45 }}>trống</span>}
                </button>
              )}
            </div>

            {readOnly ? null : (
              <button
                type="button"
                className="prop-remove"
                aria-label={`Xoá thuộc tính ${key}`}
                title={`Xoá thuộc tính ${key}`}
                onClick={() => onRemove(key)}
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}

      {readOnly ? null : newKey === null ? (
        <button type="button" className="prop-add" onClick={() => setNewKey("")}>
          <Plus size={12} aria-hidden="true" />
          Thêm thuộc tính
        </button>
      ) : (
        <div className="prop-row">
          <input
            autoFocus
            className="prop-key-input"
            placeholder="tên"
            aria-label="Tên thuộc tính mới"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            style={inputStyle}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitNew();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setNewKey(null);
                setNewValue("");
              }
            }}
          />
          <div className="prop-value">
            <input
              placeholder="giá trị"
              aria-label="Giá trị thuộc tính mới"
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              style={{ ...inputStyle, width: "100%", maxWidth: 420 }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitNew();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setNewKey(null);
                  setNewValue("");
                }
              }}
            />
          </div>
          <button
            type="button"
            className="prop-remove"
            aria-label="Huỷ thêm thuộc tính"
            title="Huỷ"
            onClick={() => {
              setNewKey(null);
              setNewValue("");
            }}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}
