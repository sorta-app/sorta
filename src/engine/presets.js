/* The rules people can start from. */
import { aiName } from "./kinds.js";

// ---------- presets ----------
export const PRESETS = [
  {
    key: "feeds",
    title: "Product feeds",
    smart: true,
    rule: {
      name: "Product feeds",
      folder: "~/Downloads",
      when: [
        { type: "ext", values: ["xml", "csv", "tsv", "txt", "yml", "xlsx", "gz", "zip"] },
        {
          type: "any",
          label: "Known feed format",
          items: [
            { type: "xml", ns: ["http://base.google.com/ns/1.0"], label: "Google Merchant / Meta XML" },
            { type: "xml", root: ["yml_catalog"], label: "Yandex Market YML" },
            {
              type: "columns",
              columns: [
                "id",
                "title",
                "description",
                "availability",
                "condition",
                "price",
                "link",
                "image_link",
                "brand",
                "gtin",
                "mpn",
              ],
              min: 6,
              label: "Google / Meta CSV or TSV",
            },
            {
              type: "columns",
              columns: [
                "sku_id",
                "title",
                "description",
                "availability",
                "condition",
                "price",
                "link",
                "image_link",
                "brand",
              ],
              min: 6,
              label: "TikTok catalog",
            },
          ],
        },
      ],
      action: { op: "move", to: "feeds", rename: "" },
    },
  },
  {
    key: "ae",
    title: "After Effects templates",
    smart: true,
    rule: {
      name: "AE templates",
      folder: "~/Downloads",
      when: [{ type: "archive", ext: ["aep", "aepx"], label: "After Effects project inside" }],
      action: { op: "move", to: "ae_templates", rename: "" },
    },
  },
  {
    key: "psd",
    title: "Photoshop files",
    smart: true,
    rule: {
      name: "Photoshop files",
      folder: "~/Downloads",
      when: [
        {
          type: "any",
          label: "PSD, or an archive with one inside",
          items: [
            { type: "ext", values: ["psd", "psb"], label: "Photoshop file" },
            { type: "archive", ext: ["psd", "psb"], label: "Archive with a PSD inside" },
          ],
        },
      ],
      action: { op: "move", to: "psd", rename: "" },
    },
  },
  {
    key: "invoices",
    get title() {
      return `Invoices (${aiName()} decides)`;
    },
    ai: true,
    rule: {
      name: "Invoices",
      folder: "~/Downloads",
      when: [
        { type: "ext", values: ["pdf", "png", "jpg", "jpeg", "heic"] },
        { type: "ai", question: "Is this an invoice, a bill or a receipt?", label: "Invoice or receipt" },
      ],
      action: { op: "move", to: "invoices/{year}", rename: "" },
    },
  },
  {
    key: "old-installers",
    title: "Trash old installers",
    rule: {
      name: "Old installers",
      folder: "~/Downloads",
      scope: "all",
      when: [
        { type: "kind", values: ["installer"] },
        { type: "age", op: "gt", days: 14 },
      ],
      action: { op: "trash" },
    },
  },
  {
    key: "copies",
    title: "Trash exact copies",
    rule: {
      name: "Exact copies",
      folder: "~/Downloads",
      scope: "all",
      when: [{ type: "dupe" }],
      action: { op: "trash" },
    },
  },
  {
    key: "shots",
    title: "Screenshots",
    rule: {
      name: "Screenshots",
      folder: "~/Desktop",
      when: [
        { type: "kind", values: ["image"] },
        {
          type: "any",
          label: "Screenshot name",
          items: [
            { type: "name", op: "starts", value: "Screenshot" },
            { type: "name", op: "starts", value: "Screen Shot" },
            { type: "name", op: "starts", value: "Снимок экрана" },
          ],
        },
      ],
      action: { op: "move", to: "Screenshots/{year}-{month}", rename: "" },
    },
  },
  {
    key: "installers",
    title: "Installers",
    rule: {
      name: "Installers",
      folder: "~/Downloads",
      when: [{ type: "kind", values: ["installer"] }],
      action: { op: "move", to: "Installers", rename: "" },
    },
  },
  {
    key: "images",
    title: "Images",
    rule: {
      name: "Images",
      folder: "~/Downloads",
      when: [{ type: "kind", values: ["image"] }],
      action: { op: "move", to: "Images", rename: "" },
    },
  },
];
