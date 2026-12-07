export const isAttachment = (address: string): boolean => /^(\.\/)?files\//.test(address);

export function attachmentPath(address: string): string | null {
  try {
    return decodeURIComponent(address.split(/[?#]/)[0] ?? "");
  } catch {
    return null;
  }
}

export function attachmentName(address: string): string {
  const path = attachmentPath(address) ?? address;
  return path.replace(/\/+$/, "").split("/").pop() ?? path;
}
