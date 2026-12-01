import Image, { type ImageProps } from "next/image";
import { BASE_PATH } from "@/lib/site";

// Static exports do not add the base path to unoptimized images, so do it here.
export function Shot({ src, alt, ...rest }: Omit<ImageProps, "src"> & { src: string }) {
  return <Image src={`${BASE_PATH}${src}`} alt={alt} {...rest} />;
}
