import type { MetadataRoute } from "next";

// Lets phones add TripWeave to the home screen; trip mode then opens like an app and keeps working offline.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "TripWeave",
    short_name: "TripWeave",
    description: "Plan trips with real places, then use trip mode on the road.",
    start_url: "/trips",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#245fd8",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
