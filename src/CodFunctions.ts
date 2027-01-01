import { CodFunction } from "./CodFunction";
import { defs } from "./CodFunctionsDefinitions";
import { GscGame } from "./GscConfig";


export class CodFunctions {

    private static indexedCount = -1;
    private static byName: Map<string, CodFunction[]> = new Map();
    private static byGame: Map<GscGame, CodFunction[]> = new Map();

    private static ensureIndex(): void {
        if (this.indexedCount === defs.length) {
            return;
        }
        this.byName = new Map();
        this.byGame = new Map();
        for (const d of defs) {
            const key = d.name.toLowerCase();
            let list = this.byName.get(key);
            if (!list) {
                list = [];
                this.byName.set(key, list);
            }
            list.push(d);
        }
        this.indexedCount = defs.length;
    }

    /*
     * Check if a function definition matches the given game.
     * CoD2 MP + zk_libcod and CoD2 MP + CoD2x inherit all CoD2 MP functions.
     */
    private static matchesGame(funcGames: string[], game: GscGame): boolean {
        if (funcGames.includes(game)) {
            return true;
        }
        if (game === GscGame.CoD2MPZkLibcod && funcGames.includes(GscGame.CoD2MP)) {
            return true;
        }
        if (game === GscGame.CoD2MPCod2x && funcGames.includes(GscGame.CoD2MP)) {
            return true;
        }
        return false;
    }

    static getDefinitions(game: GscGame): CodFunction[] {
        if (game === GscGame.UniversalGame) {
            return defs;
        }
        this.ensureIndex();
        let cached = this.byGame.get(game);
        if (!cached) {
            if (game === GscGame.CoD2MPZkLibcod || game === GscGame.CoD2MPCod2x) {
                // Deduplicate inherited CoD2 MP entries overridden by the active variant
                const overridden = new Set<string>();
                for (const d of defs) {
                    if (d.games.includes(game)) {
                        overridden.add(d.name.toLowerCase() + "|" + (d.callOn !== "" ? "1" : "0"));
                    }
                }
                cached = defs.filter(d => {
                    if (d.games.includes(game)) {
                        return true;
                    }
                    if (!CodFunctions.matchesGame(d.games, game)) {
                        return false;
                    }
                    const key = d.name.toLowerCase() + "|" + (d.callOn !== "" ? "1" : "0");
                    return !overridden.has(key);
                });
            } else {
                cached = defs.filter(d => CodFunctions.matchesGame(d.games, game));
            }
            this.byGame.set(game, cached);
        }
        return cached;
    }

    public static isPredefinedFunction(funcName: string, game: GscGame | undefined) {
        if (game === GscGame.UniversalGame) {
            return false;
        }
        this.ensureIndex();
        const candidates = this.byName.get(funcName.toLowerCase());
        if (!candidates) {
            return false;
        }
        return candidates.some(d => game === undefined || CodFunctions.matchesGame(d.games, game));
    }

    public static getByName(funcName: string, hasCallOn: boolean | undefined = undefined, game: GscGame | undefined) {
        this.ensureIndex();
        const candidates = this.byName.get(funcName.toLowerCase());
        if (!candidates) {
            return undefined;
        }

        const matchesCallOn = (f: CodFunction): boolean => {
            if (hasCallOn !== undefined) {
                if (hasCallOn && f.callOn === "") { return false; }
                if (!hasCallOn && f.callOn !== "") { return false; }
            }
            return true;
        };

        // Prefer exact variant overrides over inherited CoD2 MP definitions
        if (game === GscGame.CoD2MPZkLibcod || game === GscGame.CoD2MPCod2x) {
            const exactMatch = candidates.find(f =>
                f.games.includes(game) && matchesCallOn(f)
            );
            if (exactMatch) { return exactMatch; }
        }

        return candidates.find(f => {
            if (game && !CodFunctions.matchesGame(f.games, game)) {
                return false;
            }
            return matchesCallOn(f);
        });
    }
}

