defmodule GrangeWeb.AuthEmailTest do
  @moduledoc false
  use GrangeWeb.ConnCase, async: false

  alias Grange.{Accounts, FarmStore, Mailer}

  @alice %{
    "username" => "Alice",
    "email" => "alice@example.test",
    "password" => "harvest-please"
  }

  setup do
    Accounts.reset()
    FarmStore.reset()
    Mailer.Console.reset()
    :ok
  end

  defp json_post(conn, path, params) do
    conn
    |> put_req_header("content-type", "application/json")
    |> post(path, Jason.encode!(params))
  end

  test "register allows multiple accounts with the same email" do
    assert %{"ok" => true, "pending" => true} =
             json_post(build_conn(), "/api/auth/register", @alice) |> json_response(201)

    bob = %{@alice | "username" => "Bob"}

    assert %{"ok" => true, "pending" => true} =
             json_post(build_conn(), "/api/auth/register", bob) |> json_response(201)

    assert %{"ok" => true} =
             json_post(build_conn(), "/api/auth/resend-verification", %{
               "email" => @alice["email"]
             })
             |> json_response(200)

    assert %{"ok" => true} =
             json_post(build_conn(), "/api/auth/request-password-reset", %{
               "email" => @alice["email"]
             })
             |> json_response(200)
  end
end
