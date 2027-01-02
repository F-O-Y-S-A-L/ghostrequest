defmodule GhostRequestElixirOtel.PhoenixSetup do
  @moduledoc """
  Reference setup for Phoenix applications using the official `:opentelemetry_phoenix` package.

  Call `GhostRequestElixirOtel.PhoenixSetup.setup!()` in your `Application.start/2`
  before starting `YourAppWeb.Endpoint`.
  """

  def setup!(adapter \\ :cowboy2) do
    OpentelemetryPhoenix.setup(adapter: adapter)
  end
end
