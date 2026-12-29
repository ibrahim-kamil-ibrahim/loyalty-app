-- CreateTable: translation catalog (Somali enum value is added by 20261226000000_add_language_so).
CREATE TABLE "translations" (
    "key" TEXT NOT NULL,
    "en" TEXT NOT NULL,
    "am" TEXT,
    "om" TEXT,
    "so" TEXT,
    "source" TEXT,

    CONSTRAINT "translations_pkey" PRIMARY KEY ("key")
);
