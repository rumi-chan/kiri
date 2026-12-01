import { Languages } from "lucide-react";
import { siGithub } from "simple-icons";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { SUPPORTED_LANGUAGES, useI18n } from "~/lib/i18n";
import type { Language } from "~/types";

export const Header = () => {
  const { language, setLanguage, t } = useI18n();

  return (
    <header
      id="popup-header"
      className="flex w-full shrink-0 items-center justify-between"
    >
      <h1 className="font-heading text-xl font-bold tracking-tight text-primary">
        Kiri
      </h1>

      <div className="flex items-center gap-0.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              id="languages-button"
              aria-label={t("languages")}
              title={t("languages")}
              className="flex items-center justify-center rounded-lg p-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <Languages className="size-[18px]" strokeWidth={1.8} />
              <span className="sr-only">{t("languages")}</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-36">
            <DropdownMenuLabel>{t("languages")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={language}
              onValueChange={(value) => setLanguage(value as Language)}
            >
              {SUPPORTED_LANGUAGES.map((supportedLanguage) => (
                <DropdownMenuRadioItem
                  key={supportedLanguage.id}
                  value={supportedLanguage.id}
                >
                  {t(supportedLanguage.labelKey)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <a
          href="https://github.com/rumi-chan/kiri"
          target="_blank"
          rel="noreferrer noopener"
          className="flex items-center justify-center rounded-lg p-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          <svg
            role="img"
            aria-label="GitHub"
            viewBox="0 0 24 24"
            className="size-[18px]"
            fill="currentColor"
          >
            <path d={siGithub.path} />
          </svg>
          <span className="sr-only">GitHub</span>
        </a>
      </div>
    </header>
  );
};
