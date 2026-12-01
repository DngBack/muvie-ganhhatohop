import { NextResponse } from "next/server";
import game from "../../../content/game.json";

export function GET() {
  return NextResponse.json(game);
}
