export type Type = "dialog" | "xmb";

export interface Dialog {
  filename: string;
  strings: string[];
  translate: string[];
};

export interface XmbItem {
  "_offset": number;
  "_offsetHex": string;
  "_text": string;
  "_size": number;
  translate: string | null;
};

export type Xmb = XmbItem[]