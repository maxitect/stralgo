// SPEC §8.3: the studios and channels the Tastes page asks about by itself: those that people know by name, in many
// countries. A search finds every other one. The ids are TMDB's, of its production companies and networks.

export const askedStudios: readonly number[] = [
  // The large film studios
  33, // Universal Pictures
  174, // Warner Bros. Pictures
  4, // Paramount Pictures
  5, // Columbia Pictures
  25, // 20th Century Fox
  21, // Metro-Goldwyn-Mayer
  2, // Walt Disney Pictures
  12, // New Line Cinema
  7, // DreamWorks Pictures
  1632, // Lionsgate
  923, // Legendary Pictures
  // Names that stand for a kind of film
  420, // Marvel Studios
  429, // DC
  1, // Lucasfilm
  41077, // A24
  90733, // NEON
  3172, // Blumhouse Productions
  1314, // Hammer Film Productions
  14, // Miramax
  10146, // Focus Features
  43, // Fox Searchlight Pictures
  56, // Amblin Entertainment
  11461, // Bad Robot
  878, // Happy Madison Productions
  // Animation
  3, // Pixar
  6125, // Walt Disney Animation Studios
  521, // DreamWorks Animation
  6704, // Illumination
  2251, // Sony Pictures Animation
  9383, // Blue Sky Studios
  2785, // Warner Bros. Animation
  1353, // Hanna-Barbera Cartoons
  297, // Aardman
  11537, // LAIKA
  10342, // Studio Ghibli
  5542, // Toei Animation
  3464, // Madhouse
  2849, // BONES
  21444, // MAPPA
  5438, // Kyoto Animation
  // Beyond Hollywood
  10163, // Working Title
  288, // BBC Film
  6705, // Film4 Productions
  694, // StudioCanal
  9, // Gaumont
  882, // TOHO
  1569, // Yash Raj Films
  86418, // Studio Dragon
];

export const askedChannels: readonly number[] = [
  // Streaming
  213, // Netflix
  1024, // Prime Video
  2739, // Disney+
  2552, // Apple TV
  3186, // HBO Max
  453, // Hulu
  4330, // Paramount+
  3353, // Peacock
  247, // YouTube
  1112, // Crunchyroll
  // Television, by country
  49, // HBO
  2, // ABC (United States)
  6, // NBC
  16, // CBS
  19, // FOX
  71, // The CW
  88, // FX
  174, // AMC
  67, // Showtime
  318, // STARZ
  77, // Syfy
  30, // USA Network
  14, // PBS
  33, // MTV
  47, // Comedy Central
  4, // BBC One
  332, // BBC Two
  9, // ITV1
  26, // Channel 4
  23, // CBC Television
  290, // TF1
  31, // ZDF
  60, // TV Globo
  193, // Telemundo
  2334, // NHK
  866, // tvN
  885, // JTBC
  // Children, animation and documentaries
  56, // Cartoon Network
  80, // Adult Swim
  13, // Nickelodeon
  54, // Disney Channel
  43, // National Geographic
  64, // Discovery
];
